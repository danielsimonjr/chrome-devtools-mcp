# Fork-only notes

This directory is **not present upstream**, so anything documented here can never
conflict during a sync. Fork invariants belong here rather than in `CONTRIBUTING.md`
or `CHANGELOG.md`. Release tooling rewrites both of those upstream. The fork changelog
is `.fork/CHANGELOG.md`.

## What this fork changes

Verify it with `git diff --name-status <last merged tag> HEAD -- . ':!plugin' ':!.fork'`.

| path                                      | why                                                                           |
| ----------------------------------------- | ----------------------------------------------------------------------------- |
| `.claude-plugin/plugin.json`              | Claude Code manifest for a `./` install. It launches the bundle with `node`.  |
| `.claude-plugin/marketplace.json`         | The marketplace entry. Its source is `./plugin`.                              |
| `plugin/`                                 | The shipped runtime: `.claude-plugin/plugin.json`, `build/src` and `skills/`. |
| `.fork/`                                  | This directory: scripts, the sync policy, and these notes.                    |
| `.github/workflows/sync-upstream.yml`     | The upstream sync job.                                                        |
| `.github/workflows/fork-bundle-check.yml` | The fork's own CI gate.                                                       |
| other files in `.github/workflows/`       | Upstream workflows, kept as the fork has them. They are disabled in the fork. |
| `AGENTS.md`                               | Fork notes. They sit at the top, away from the end where upstream appends.    |
| `eslint.config.js`                        | One ignore line for `.fork/`.                                                 |

`package.json`, `package-lock.json`, `src/version.ts`, `.gitignore` and `CHANGELOG.md`
are identical to upstream. The fork never edits a file that upstream's release tooling
rewrites, so a sync never conflicts on one.

## The build and the plugin directory

Upstream builds with GN and Ninja. `node .fork/build-runtime.mjs` runs the release build that
upstream publishes from. Both workflows call this script, so the build steps exist once. The
script reads `.fork/build-config.json`, the only place that names the upstream URL, the tag
format, the revision trailer and the GN arguments. FORK_BUILD_CONFIG overrides the config path.
`--dry-run` prints the commands and runs none of them.

The script picks the build from the upstream layout of the tree. The layout is `for_agents` when
`scripts/setup-devtools-frontend.ts` exists, and `standalone` when it does not:

- **standalone** (upstream up to 1.15.0): `npm run sync` and `npm run build:release`.
- **for_agents** (upstream from 1.16.0): see "The for_agents layout" below.

Both layouts write `out/Default/gen/src`. That directory is the package runtime. Two scripts turn it
into `plugin/`:

- `node .fork/sync-plugin-dir.mjs` copies the files that `npm pack --dry-run` lists. The
  file set therefore equals the `files` list of `package.json`, negations included. The
  script keeps no copy of that list. It writes `plugin/build/src` and `plugin/skills`.
- `node .fork/apply-patches.mjs` writes the two plugin manifests and the version fields of
  the marketplace. The version comes from `package.json`. One launcher definition serves both
  manifests, and it carries `--no-usage-statistics`.

In the standalone layout, the repository root `build/` directory is not tracked. Every `gn gen` runs
`scripts/link-devtools-deps.ts`, which deletes the root `build/` and links it to
`third_party/devtools-frontend/build`. Upstream's `.gitignore` ignores `/build`.

## The for_agents layout

From 1.16.0 the upstream repository is a read-only mirror of the `for_agents/` directory of
devtools-frontend. The mirror has no `npm run sync`, no GN files and no submodule. Its
`package.json` scripts build with `autoninja -C ../out/...`, which works only inside a
devtools-frontend checkout. Upstream's publish job therefore builds in three steps. The script
runs the same three steps:

1. `scripts/setup-devtools-frontend.ts` checks out devtools-frontend, runs `gclient sync` and
   builds the `for_agents` target. The work directory holds the checkout and depot_tools. It
   lies outside the repository.
2. `scripts/stage-npm-package.ts` copies the build output to `out/Default/gen/src`.
3. `scripts/verify-npm-package.js` checks the file list of the staged package.

**The revision is pinned.** Each release commit records the devtools-frontend revision in a
`GitOrigin-RevId` trailer. The script reads the trailer of the tag `chrome-devtools-mcp-v<version>`
and passes it as `--rev`. It fetches the tag from the upstream URL when the clone has none. Without
`--rev`, upstream's script reads the trailer from the HEAD commit. On a fork branch that commit is
a merge or a fork commit with no trailer, and the script would build the devtools-frontend main
branch. The fork script fails when the trailer is missing or is not a 40-digit revision.

The fork needs no `npm ci` in this layout. `sync-plugin-dir.mjs` runs `npm pack` with
`--ignore-scripts`, and no other fork script needs `node_modules`.

`plugin/build` is not ignored, so a plain `git add` stages it. **Never use `git add -f`.** A
forced add once committed a TypeScript build cache (`*.tsbuildinfo`) that `.gitignore`
excludes.

## The sync merge: one policy file

`sync-upstream.yml` merges the latest upstream release tag into `sync/<version>` with
`git merge --no-commit --no-ff`. The merge stays open until `.fork/resolve-merge.mjs` ran.
The script reads `.fork/sync-policy.json`, the only list of fork-owned paths:

- `ours` lists the hand-kept manifests. A conflict takes the fork's copy. The next step
  regenerates the version and the launcher, so no manual merge of a manifest is ever needed.
- `oursTrees` lists `.github/workflows`. The whole tree returns to the fork's state, and a
  workflow that upstream added is removed.

A conflict in any other path fails the run and names the path. Those files are hand-written,
and a conflict there is a decision for a human. The script also fails when no merge is open,
so a merge that never started cannot pass.

**Why the manifests take the fork's side.** A three-way merge of a generated file yields a
file that no generator would write. The fork regenerates the manifests from `package.json`, so
the merge only has to leave valid JSON.

**Why the merge stays open.** `.github/workflows` must return to the fork's state even when git
merged it without a conflict. That needs the merge uncommitted.

**Residual conflicts.** Two small fork edits live in upstream-owned files: the `AGENTS.md` top
section and one `eslint.config.js` line. They conflict only when upstream edits the lines next to
them. The run then fails and names the file. Resolve it by hand and keep the fork lines.

Keep every other fork note out of upstream-owned files. A note in `CONTRIBUTING.md` conflicted on
every run when upstream rewrote the section around it (1.16.0). Put a new note in this directory.

### Run a sync by hand

```sh
git fetch upstream --tags
git checkout -b sync/<version> origin/main
git merge --no-commit --no-ff chrome-devtools-mcp-v<version>
node .fork/resolve-merge.mjs
git commit --no-edit
node .fork/build-runtime.mjs
node .fork/sync-plugin-dir.mjs && node .fork/apply-patches.mjs
node .fork/smoke-test.mjs
git rm -r -q --cached --ignore-unmatch -- plugin/build plugin/skills
git add -- plugin .claude-plugin
```

Then commit. After the commit, `node .fork/check-bundle-content.mjs` proves that the commit equals
a fresh build. Run it again from a clean build to check reproducibility.

### Why `git rm --cached` comes before `git add`

A command that adds the files that exist cannot stage a deletion on its own. A file that
upstream removes would stay committed, and the plugin would only grow. Removing the paths from the
index first makes the index match the files on disk exactly. `--cached` keeps the files in place.

## CI checks

`fork-bundle-check.yml` runs on pull requests and on pushes to `main`. It runs the unit tests of
`.fork/build-runtime.mjs` (`node --test .fork/build-runtime.test.mjs`; do not point the runner at
the directory, because it would start every script in it). It runs the build, regenerates `plugin/`,
then runs two checks:

- `.fork/check-bundle-content.mjs` compares `plugin/build`, `plugin/skills` and the three generated
  manifests with the committed bytes. It fails on a differing file, a missing file, a new file that
  is not a source map, and an absolute path through a `node_modules` folder outside the repository.
- `.fork/smoke-test.mjs` copies `plugin/` to a temporary directory with no `node_modules` on any
  ancestor and starts the server with the command from the manifest. It sends an MCP `initialize`
  request and waits for a reply. A test inside the repository proves nothing, because node resolves a
  missing package from the repository's `node_modules`.

The check does **not** run upstream's test suite. The suite tests upstream source that the fork
does not change, and it needs a Chrome download and the full build. To run it by hand:

```sh
npx puppeteer browsers install chrome
npm run test
```

## Workflows: upstream's are dropped, ours are kept

The merge restores `.github/workflows/` to the fork's state, so a sync branch never carries a
change to a workflow file.

This is a platform limit. `GITHUB_TOKEN` cannot push under `.github/workflows/`. That needs the
`workflows` GitHub App permission, and a workflow cannot request it in its `permissions:` block.
The rejection names a file, so it reads like a merge problem:

```
! [remote rejected] sync/1.7.0 -> sync/1.7.0 (refusing to allow a GitHub App to
  create or update workflow `.github/workflows/pre-release.yml` without
  `workflows` permission)
```

Dropping them is right on the merits too. Upstream's workflows are release automation for a
package name that this fork does not own and must never publish.

## `gh` in a fork resolves against the PARENT: always pass `--repo`

This is a real GitHub fork, so a bare `gh pr create` or `gh pr list` targets the parent
repository:

- `gh pr create` fails with `GraphQL: Resource not accessible by integration (createPullRequest)`.
  The message names a permission and not the repository, so it reads as a missing
  `pull-requests: write`.
- `gh pr list --head` lists the parent's pull requests, so it always finds none. The guard
  "a PR is already open, leave the branch alone" never fires, and the next run deletes a sync
  branch from under its own open PR.

`gh pr create` also needs an explicit `--base`, because the default base is the parent's.

## A failed run leaves a branch behind

A `sync/<version>` branch from a failed run blocks every later run: the new branch starts at
current `main`, the old remote branch does not, and each push is rejected as non-fast-forward.
The job replaces a branch that has no open PR.

## Do not add an npm-publish step

The package name `chrome-devtools-mcp` is **owned upstream**. A publish from this fork fails
authentication, and an `E404` on `PUT` reads as a missing package instead of a package that is not
yours.
