# factotum collector

The reference collector for ansible-factotum. It is a working playbook (it feeds the
[zjleblanc/ansible-factotum-store](https://github.com/zjleblanc/ansible-factotum-store) repo behind
the demo) and a starting point if you deploy the factotum app against your own inventory. The app only
reads git, so any process that writes the same store layout works; this playbook is one way to do it.

`pb_factotum_collector.yml` gathers all facts (setup `all`, packages, services) from hosts in
the `factotum` group and commits two normalized YAML files per host to the fact store repo, scoped by AAP
Organization → Inventory (`facts/<org>/<inventory>/<host>.static.yml` and `.dynamic.yml`), plus a run log
(`runs/<org>/<inventory>/<timestamp>[-job<id>].json`) recording attempted,
successful, failed and drifted hosts. A host whose package or service facts could not be collected stays
successful; the reason is stored on `hosts.notes` in the run log (and on `collection_errors` in that host's
`.dynamic.yml`). Commits are GPG signed by default.

- **static** - configuration-like facts, packages and services. Only these files count toward
  drift, so `git log -p -- facts/<host>.static.yml` is the true change history of a host.
- **dynamic** - volatile facts (clock, uptime, load, free memory/disk, ...) plus the run id,
  collection timestamp and any collection errors. Rewritten every run.

The normalization filters (`factotum_normalize`, `factotum_select`) live in `filter_plugins/factotum.py`
next to the playbook, so Ansible picks them up without any collection install.

## Organization / Inventory scope

A job template in AAP belongs to one organization and uses one inventory, so every run writes to one scope:

```
facts/<org>/<inventory>/_meta.yml        # real names + AAP ids (maps the directories back)
facts/<org>/<inventory>/<host>.static.yml
facts/<org>/<inventory>/<host>.dynamic.yml
runs/<org>/<inventory>/<run_id>.json
```

- Directory names are snake_cased real names: lowercase, runs of anything but `a-z0-9` become `_`.
  "Autodotes Lab" becomes `autodotes_lab`.
- **Inventory**: taken from `awx_inventory_name` and `awx_inventory_id`, which AAP injects.
- **Organization**: AAP does not inject it. Set `factotum_organization` (and optionally `factotum_organization_id`)
  as an extra var on the job template. The play stops before gathering anything if either name is missing.
- **Renames**: if the store already has a `_meta.yml` with this run's inventory id, that directory is reused even
  when the inventory has been renamed (only the names in `_meta.yml` change). A meta file with no id is adopted
  by slug, and the id is filled in.
- **Conflicts**: the play fails rather than mixing data if two inventories slug to the same directory, or if an
  inventory moved to another organization. For a move, `git mv` the directory under `facts/` and `runs/`; the app
  treats a same-content move as a move, not drift, so history is kept.

The `_meta.yml` and the scoped directories are what the app uses for its Organization → Inventory filter. They are
also the boundary for any future access control.

## Running it

From the command line, against your own store and without signing:

```bash
cd collector
cp inventory.example.yml inventory.yml   # edit hosts
ansible-playbook -i inventory.yml pb_factotum_collector.yml \
  -e factotum_repo_url=git@github.com:<owner>/ansible-factotum-store.git \
  -e factotum_git_sign=false \
  -e '{"factotum_organization": "Default", "factotum_inventory": "Lab Hosts"}' \
  -e '{"git_user_name": "Factotum Collector", "git_user_email": "factotum@example.com"}'
```

Pass values that contain spaces as JSON (as above). `-e key=value` splits on spaces.

Git uses your ssh-agent to reach the repo, with strict host key checking against
`factotum_git_known_hosts` (GitHub by default; override it for another git host).

In AAP, point a project at this repo, set the job template's playbook to
`collector/pb_factotum_collector.yml`, add `factotum_organization: <your org name>` to its extra vars, and
attach the credentials below. Schedule it at whatever
cadence you want history at; each run is one commit, which the app shows as one run.

Then point the app at the same repo (`FACTOTUM_REPO_URL`, see the top-level README).

## Configuring what is collected

With no settings, the collector behaves exactly as described above. You can tune three things:

- **Exclusions:** facts that are never written to the store.
- **Classification:** which facts are dynamic (state) and which are static (drift).
- **Package and service collection:** each can be switched off.

| Variable | Default | Effect |
|---|---|---|
| `factotum_exclude_facts` | `[]` | Paths removed before anything is written. They appear in neither file. |
| `factotum_dynamic_facts_extra` | `[]` | Paths added to the built-in dynamic list. |
| `factotum_static_facts` | `[]` | Entries removed from the dynamic list, so those facts stay static and count as drift. Matches list entries exactly (e.g. `mounts.*.inode_total`). |
| `factotum_dynamic_facts` | built-in list (see the playbook) | Replaces the whole dynamic list. Prefer `_extra` / `factotum_static_facts`, so you keep future additions to the defaults. |
| `factotum_collect_packages` | `true` | `false` skips `package_facts`. The static file then has `packages: {}`. |
| `factotum_collect_services` | `true` | `false` skips `service_facts`. The static file then has `services: {}`. |
| `factotum_package_manager` | `auto` | Passed to `package_facts` as `manager` (e.g. `rpm`, `apt`). |

### Static vs dynamic

- **Static** (`<host>.static.yml`): configuration-like facts, plus packages and services. Every change here is recorded and shown as **drift**: in the run log, on the dashboard heatmap and in host history.
- **Dynamic** (`<host>.dynamic.yml`): rewritten every run and never counted as drift. The app shows it as current **state** and extracts metrics from it (load, memory, mount usage).

A fact that changes on most runs without anyone changing the host belongs in dynamic. The dashboard's "Changes most runs" tag points these out. A fact you want alerted on when it changes belongs in static. A fact that is only noise, such as interfaces a container runtime creates and removes, belongs in `factotum_exclude_facts`.

### Path syntax

Paths are relative to `ansible_facts` (no `ansible_` prefix) and dotted:

| Pattern | Matches |
|---|---|
| `uptime_seconds` | A top-level fact |
| `memory_mb.real.free` | A nested key |
| `facter_*` | Keys by [fnmatch](https://docs.python.org/3/library/fnmatch.html) glob (`*`, `?`, `[abc]`), in any segment |
| `mounts.*.inode_total` | `*` steps into every item of a list |
| `interfaces.veth*` | When the last segment meets a list of strings, matching items are removed (exclusions only) |
| `packages.kernel-devel*`, `services.user@*` | Package and service entries by name; both live under `ansible_facts` |

Limitation: a segment can't contain a `.`, so you can't match IPv4 addresses inside `all_ipv4_addresses`.

### Where to set them

These are read per host, so you can set them anywhere Ansible takes variables. Most specific wins:

- **Job template extra vars** (AAP) or `-e` on the command line: applies to the whole run.
- **AAP inventory, group or host variables**, or `group_vars/` / `host_vars/`: applies to those hosts only. This is how you give one class of machines its own rules.
- **A vars file**: `-e @factotum.yml`.

The playbook deliberately doesn't define these names in its `vars:` block. Play vars outrank inventory vars, so defining them there would make group and host overrides impossible.

### Examples

OpenShift / Kubernetes nodes: ignore veth interfaces and link-local addresses the container runtime creates and removes (`group_vars/openshift_nodes.yml`, or the group's variables in AAP):

```yaml
factotum_exclude_facts:
  - veth*                        # per-interface fact blocks
  - interfaces.veth*             # names in the interface list
  - all_ipv6_addresses.fe80:*
  - locally_reachable_ips.ipv6.fe80:*
```

Treat inode totals as drift again. The built-in list classes them as state, because filesystems that allocate inodes on demand (XFS, tmpfs, overlay) grow them with usage:

```yaml
factotum_static_facts:
  - mounts.*.inode_total
```

A job template that skips services, pins the package manager and adds a site-specific volatile fact:

```yaml
factotum_organization: Default
factotum_collect_services: false
factotum_package_manager: rpm
factotum_dynamic_facts_extra:
  - local.myapp.last_deploy
```

### Changing settings later

The store only records what each run wrote, so a settings change shows up once as drift. On the first run after the change:

- **Newly excluded or newly dynamic facts** show as removed from `.static.yml`.
- **Facts moved back to static** show as added.
- **Turning packages or services off** shows every entry as removed.

After that run, history continues normally. Expect one large "drifted" commit when you roll out a change across an inventory.

## Fact store repository

The collector clones `factotum_repo_branch` and checks that branch out. The branch has to already
exist, so a brand-new empty GitHub repo fails the clone (`Remote branch main not found in upstream origin`).
GitHub does not create `main` until the first commit.

Push one commit, then point `factotum_repo_url` at it (a README is enough; `facts/` and `runs/` are created
by the play):

```bash
git init -b main
echo '# factotum store' > README.md
git add README.md
git commit -m "Initial commit"
git remote add origin git@github.com:<owner>/ansible-factotum-store.git
git push -u origin main
```

The SSH key the job uses (the Machine credential, or the optional deploy key) needs write access to that
repo. With `factotum_git_sign` left on, the Factotum Git credential has to supply the GPG key and a
name/email that matches it.

## Job template credentials

| Credential | Purpose |
|---|---|
| Machine | SSH to `factotum` hosts. AAP loads this key into the job's ssh-agent, which git also uses to reach GitHub **if** that key is authorized on the repo. |
| Factotum Git (custom, below) | GPG signing key + commit identity, and optionally a dedicated GitHub deploy key. |

A job template takes only one Machine credential. If the host key shouldn't have GitHub
access, put a deploy key (with write access) in the optional `git_ssh_private_key` field; when
that file is non-empty it is used exclusively for git (`IdentitiesOnly=yes`), otherwise git
falls back to the Machine credential via ssh-agent.

For GitHub to show commits as **Verified**, upload the GPG public key to the GitHub account
whose verified email matches `git_user_email`, and make sure the key has a UID with that email.

## Custom credential type: Factotum Git

**Input configuration**

```yaml
fields:
  - id: gpg_private_key
    type: string
    label: GPG Private Key
    help_text: ASCII-armored output of `gpg --armor --export-secret-keys <key id>` (no passphrase)
    multiline: true
    secret: true
  - id: git_user_name
    type: string
    label: Git Author Name
  - id: git_user_email
    type: string
    label: Git Author Email
    help_text: Must match a UID on the GPG key and a verified email on the GitHub account
  - id: git_ssh_private_key
    type: string
    label: GitHub Deploy Key (optional)
    help_text: Leave empty to use the Machine credential's key via ssh-agent
    format: ssh_private_key
    multiline: true
    secret: true
required:
  - gpg_private_key
  - git_user_name
  - git_user_email
```

**Injector configuration**

```yaml
env:
  GPG_PRIVATE_KEY_FILE: !unsafe "{{ tower.filename.gpg }}"
  GIT_SSH_PRIVATE_KEY_FILE: !unsafe "{{ tower.filename.ssh }}"
  GIT_AUTHOR_NAME: !unsafe "{{ git_user_name }}"
  GIT_AUTHOR_EMAIL: !unsafe "{{ git_user_email }}"
extra_vars:
  git_user_name: !unsafe "{{ git_user_name }}"
  git_user_email: !unsafe "{{ git_user_email }}"
file:
  template.gpg: !unsafe "{{ gpg_private_key }}"
  template.ssh: !unsafe "{{ git_ssh_private_key }}"
```

## Execution environment requirements

`git`, `gpg` (gnupg2) and `ssh` must be available in the execution environment.

## Useful variables

| Variable | Default | Notes |
|---|---|---|
| `factotum_organization` | (none, required) | Real AAP organization name; set on the job template |
| `factotum_organization_id` | `""` | Optional; recorded in `_meta.yml` |
| `factotum_inventory` | `awx_inventory_name` | Set it for CLI runs |
| `factotum_inventory_id` | `awx_inventory_id` | Keeps the directory stable across inventory renames |
| `factotum_repo_url` | `git@github.com:zjleblanc/ansible-factotum-store.git` | |
| `factotum_repo_branch` | `main` | Must already exist. An empty repo has no branch to clone; seed it with one commit first |
| `factotum_git_sign` | `true` | The run fails early if no GPG key is provided |
| `factotum_become` | `true` | Set `false` for Windows hosts |
| `factotum_exclude_facts` | `[]` | Never stored. See [Configuring what is collected](#configuring-what-is-collected) |
| `factotum_dynamic_facts` | volatile facts | Dotted paths/globs routed to `.dynamic.yml` instead of `.static.yml` (replaces the built-in list) |
| `factotum_dynamic_facts_extra` | `[]` | Added to the dynamic list |
| `factotum_static_facts` | `[]` | Removed from the dynamic list (kept as drift) |
| `factotum_collect_packages` / `factotum_collect_services` | `true` | Skip `package_facts` / `service_facts` |
| `factotum_package_manager` | `auto` | `package_facts` manager |
| `factotum_identity_keys` | `mount`, `device`, `name` | Kept on list items in `.dynamic.yml` so values stay attributable |
| `factotum_sort_lists` | unordered fact lists | Scalar lists sorted for stable output |

The collection settings (exclusions through `factotum_sort_lists`) are read per host, so inventory, group and host
variables work as well as extra vars. The other variables are play vars: set them as extra vars.
| `factotum_git_known_hosts` | GitHub's published host keys | Strict host key checking, no trust on first use |
