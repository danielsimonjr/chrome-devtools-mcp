# Fork changelog

This file records the changes that exist only in this fork. Upstream owns `CHANGELOG.md`,
and release-please rewrites it on every release, so a fork entry there conflicts on every sync.

## Unreleased (fork)

### Changed

- The sync workflow starts the bundle check on the sync branch, so a sync pull request shows its
  check result. A pull request opened with the workflow token starts no workflow.
- Sync to upstream 1.14.0 (from 1.8.1). The fork version now equals the upstream version.
- **The plugin is built from upstream's GN release build.** Upstream 1.13.0 removed the rollup
  bundle, so `npm run bundle` and `npm run plugin:sync` are gone. `npm run sync` and
  `npm run build:release` write `out/Default/gen/src`. `.fork/sync-plugin-dir.mjs` copies
  the files that `npm pack` ships into `plugin/build/src` and `plugin/skills`. The script
  replaces `scripts/sync-plugin-dir.ts`, so `package.json` is identical to upstream again.
- The repository root `build/` is no longer tracked. The upstream build deletes it.
- `.fork/apply-patches.mjs` now writes `plugin/.claude-plugin/plugin.json` and the
  marketplace version, and it keeps `--no-usage-statistics`. The old script dropped the flag.
- `sync-upstream.yml` merges with `--no-commit` and resolves fork-owned paths from
  `.fork/sync-policy.json` through `.fork/resolve-merge.mjs`. It runs both generation steps,
  stages `plugin/` and `.claude-plugin/` without `-f`, and fails when a staged path lies outside them.
- `fork-bundle-check.yml` runs the GN release build, regenerates `plugin/`, runs the content check
  and runs the isolated MCP handshake (`.fork/smoke-test.mjs`).
- The fork notes in `AGENTS.md` move to the top of the file. The fork entries of `CHANGELOG.md`
  move to this file. Neither can conflict with a release any more.
- `.fork/check-bundle-content.mjs` restores `build/` and `plugin/build/` to HEAD when it fails, so a failed run leaves no edits behind. A new `fork-bundle-check.yml` workflow runs the check on pull requests and pushes to main, because upstream's workflows are disabled in this fork.
- CI now proves that the committed `build/` and `plugin/build/src` equal a fresh build. The new step in
  `run-tests.yml` runs `npm run plugin:sync` and `node .fork/check-bundle-content.mjs` on every OS after the
  build. The check compares each tracked file byte for byte, fails on a new non-map file and on an absolute
  `node_modules` path outside the repo.
- Launch the server with `--no-usage-statistics`, in both the root and `plugin/` manifests, so this
  fork does not send usage statistics to Google (upstream's default is on). Verified by the server's
  own startup notice: present without the flag, absent with it.
- Point this fork's marketplace entry at `./plugin` instead of `./`. The plugin directory holds only
  the manifest, the rollup bundle (`build/src`) and `skills/` - 14 MB against a whole-repo install of
  roughly 1.5 GB per cached version (plus a 2.8 GB marketplace clone). Verified: the bundle runs with
  no `node_modules` under a loader that denies every non-builtin import, answers with 29 tools, and a
  real `new_page` / `list_pages` call drives headless Chrome.
- **The Claude Code plugin now lives in `plugin/`.** The marketplace entry used
  `source: "./"`, so an install cloned the whole repo (about 2.8 GB with `.git`,
  `third_party/` and `node_modules/`) and the cache held a second full copy (1.5 GB).
  `plugin/` holds only `.claude-plugin/plugin.json`, the bundled runtime
  (`plugin/build/src`, 14 MB, no source maps) and `skills/`. It has no
  `package.json`, because the rollup bundle has no runtime dependencies.
  Use a `git-subdir` marketplace entry with `path: "plugin"`.
- `npm run plugin:sync` (new, `scripts/sync-plugin-dir.ts`) refreshes `plugin/` from
  `build/src` and `skills/`. Run it after `npm run bundle`.
- Verified from a copy of `plugin/` with every non-built-in `require` and `import`
  denied: `initialize` reports 1.8.1, `tools/list` returns 29 tools, and
  `new_page` (about:blank) plus `list_pages` succeed against headless Chrome.
- Version 1.8.1 (package.json, `src/version.ts`, both `.claude-plugin` manifests).
  The root `.claude-plugin/plugin.json` still works for a `./` install.
