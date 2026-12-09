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
| `factotum_dynamic_facts` | volatile facts | Dotted paths/globs routed to `.dynamic.yml` instead of `.static.yml` |
| `factotum_identity_keys` | `mount`, `device`, `name` | Kept on list items in `.dynamic.yml` so values stay attributable |
| `factotum_sort_lists` | unordered fact lists | Scalar lists sorted for stable output |
| `factotum_git_known_hosts` | GitHub's published host keys | Strict host key checking, no trust on first use |
