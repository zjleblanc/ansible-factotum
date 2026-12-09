#!/usr/bin/python
"""Filters that normalize gathered facts into a stable, diff-friendly data model."""

import copy
import fnmatch
import json
import re

try:
    from ansible.errors import AnsibleFilterError
except ImportError:  # unit tests without ansible installed
    AnsibleFilterError = ValueError


def _sort_key(item):
    return json.dumps(item, sort_keys=True, default=str)


def _prune(data, parts):
    """Remove the key(s) matching a dotted path. Segments support fnmatch globs;
    '*' also iterates over list items (e.g. 'mounts.*.size_available'). A final
    segment other than '*' on a list removes the matching scalar items
    (e.g. 'interfaces.veth*', 'all_ipv6_addresses.fe80:*')."""
    if not parts:
        return
    head, rest = parts[0], parts[1:]
    if isinstance(data, dict):
        for key in [k for k in data if fnmatch.fnmatchcase(str(k), head)]:
            if rest:
                _prune(data[key], rest)
            else:
                del data[key]
    elif isinstance(data, list) and head == '*' and rest:
        for item in data:
            _prune(item, rest)
    elif isinstance(data, list) and head != '*' and not rest:
        data[:] = [i for i in data if isinstance(i, (dict, list)) or not fnmatch.fnmatchcase(str(i), head)]


_MISSING = object()


def _select(data, paths, identity_keys):
    """Inverse of _prune: keep only what matches the given (split) paths. Dict items of
    matched lists keep their identity keys (e.g. 'mount') so values stay attributable."""
    if any(not p for p in paths):
        return copy.deepcopy(data)
    if isinstance(data, dict):
        out = {}
        for key, value in data.items():
            sub = [p[1:] for p in paths if fnmatch.fnmatchcase(str(key), p[0])]
            if sub:
                picked = _select(value, sub, identity_keys)
                if picked is not _MISSING:
                    out[key] = picked
        return out or _MISSING
    if isinstance(data, (list, tuple)):
        sub = [p[1:] for p in paths if p[0] == '*']
        out = []
        for item in data if sub else []:
            picked = _select(item, sub, identity_keys)
            if picked is _MISSING:
                continue
            if isinstance(item, dict) and isinstance(picked, dict):
                for key in identity_keys:
                    if key in item:
                        picked.setdefault(key, copy.deepcopy(item[key]))
            out.append(picked)
        return out or _MISSING
    return _MISSING


def _normalize(data, path, sort_paths):
    if isinstance(data, dict):
        return {str(k): _normalize(v, path + [str(k)], sort_paths) for k, v in sorted(data.items(), key=lambda kv: str(kv[0]))}
    if isinstance(data, (list, tuple)):
        items = [_normalize(v, path + ['*'], sort_paths) for v in data]
        dotted = '.'.join(path)
        # Lists of records (mounts, package versions, ...) are sets; scalar lists only when asked.
        if (items and all(isinstance(i, dict) for i in items)) or any(fnmatch.fnmatchcase(dotted, p) for p in sort_paths):
            items.sort(key=_sort_key)
        return items
    return data


def _id(value):
    """Normalize an AAP id for comparison; None/'' mean unknown."""
    return None if value is None or str(value).strip() == '' else str(value).strip()


class FilterModule(object):
    def filters(self):
        return {
            'factotum_normalize': self.factotum_normalize,
            'factotum_select': self.factotum_select,
            'factotum_slug': self.factotum_slug,
            'factotum_read_metas': self.factotum_read_metas,
            'factotum_resolve_scope': self.factotum_resolve_scope,
        }

    def factotum_slug(self, name):
        """Directory name for an Organization/Inventory: lowercase, runs of anything
        but [a-z0-9] become '_', trimmed. 'Autodotes Lab' -> 'autodotes_lab'."""
        slug = re.sub(r'[^a-z0-9]+', '_', str(name or '').lower()).strip('_')
        if not slug:
            raise AnsibleFilterError('factotum_slug: %r has no usable characters' % (name,))
        return slug

    def factotum_read_metas(self, paths, facts_root):
        """Read facts/<org>/<inv>/_meta.yml files (on the controller) into
        [{'dir': '<org>/<inv>', 'meta': {...}}]. Other depths and unreadable files are skipped."""
        import os
        import yaml

        root = os.path.normpath(facts_root)
        out = []
        for path in sorted(paths or []):
            rel = os.path.relpath(os.path.normpath(path), root).replace(os.sep, '/')
            parts = rel.split('/')
            if len(parts) != 3 or parts[2] != '_meta.yml':
                continue
            try:
                with open(path) as fh:
                    meta = yaml.safe_load(fh) or {}
            except (OSError, yaml.YAMLError):
                meta = {}
            out.append({'dir': parts[0] + '/' + parts[1], 'meta': meta if isinstance(meta, dict) else {}})
        return out

    def factotum_resolve_scope(self, metas, organization, inventory, inventory_id=None):
        """Pick the store directory (facts/<dir>, runs/<dir>) for this run.

        metas: [{'dir': '<org>/<inv>', 'meta': <parsed _meta.yml>}] found in the store.
        An existing directory whose meta has the same inventory id wins, so renaming an
        inventory in AAP keeps its history in place. Otherwise the slugged names are used.
        Returns {'dir', 'org_slug', 'inventory_slug', 'meta'} (meta = existing or {}).
        """
        org_slug = self.factotum_slug(organization)
        inv_slug = self.factotum_slug(inventory)
        inv_id = _id(inventory_id)
        found = [m for m in metas or [] if isinstance(m, dict) and m.get('dir')]

        def result(entry, dir_):
            o, i = dir_.split('/', 1)
            return {'dir': dir_, 'org_slug': o, 'inventory_slug': i, 'meta': (entry or {}).get('meta') or {}}

        if inv_id:
            for m in found:
                if _id(((m.get('meta') or {}).get('inventory') or {}).get('id')) == inv_id:
                    if m['dir'].split('/', 1)[0] != org_slug:
                        # The org directory is the access boundary, so it must match the real org.
                        raise AnsibleFilterError(
                            'Inventory id %s is stored under %s but now belongs to organization %r. '
                            'Move it with `git mv facts/%s facts/%s/%s` (and the same for runs/); '
                            'factotum follows the rename, so history is kept.'
                            % (inv_id, m['dir'], organization, m['dir'], org_slug, m['dir'].split('/', 1)[1]))
                    return result(m, m['dir'])

        target = '%s/%s' % (org_slug, inv_slug)
        for m in found:
            if m['dir'] == target:
                existing = _id(((m.get('meta') or {}).get('inventory') or {}).get('id'))
                if existing and inv_id and existing != inv_id:
                    raise AnsibleFilterError(
                        '%s already holds inventory id %s; inventory %r (id %s) slugs to the same directory. '
                        'Rename one of the inventories.' % (target, existing, inventory, inv_id))
                return result(m, target)
        return result(None, target)

    def factotum_normalize(self, data, exclude=None, sort_lists=None):
        """Return a deep copy of data with excluded paths removed, keys sorted and
        unordered lists sorted deterministically."""
        data = copy.deepcopy(dict(data or {}))
        for path in exclude or []:
            _prune(data, path.split('.'))
        return _normalize(data, [], list(sort_lists or []))

    def factotum_select(self, data, include=None, identity_keys=None):
        """Return only the parts of data matching the include paths (same syntax as exclude)."""
        picked = _select(dict(data or {}), [p.split('.') for p in include or []], list(identity_keys or []))
        return {} if picked is _MISSING else picked
