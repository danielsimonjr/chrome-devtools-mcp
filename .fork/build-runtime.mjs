#!/usr/bin/env node
/**
 * @license
 * Copyright 2026 Google LLC
 * SPDX-License-Identifier: Apache-2.0
 */

// Fork-only. Builds the package runtime, `out/Default/gen/src`, in the one way that matches
// the upstream layout of the current tree. sync-upstream.yml and fork-bundle-check.yml both
// call this script, so the build steps exist once.
//
// Two upstream layouts exist:
//
//   standalone   Upstream up to 1.15.0. `npm run sync` runs `npm ci`, the devtools-frontend
//                submodule and `gclient sync`. `npm run build:release` builds the runtime.
//   for_agents   Upstream from 1.16.0. The repository is a mirror of the `for_agents/`
//                directory of devtools-frontend. The mirror has no `sync` and no GN files.
//                The runtime builds inside a devtools-frontend checkout at the revision that
//                the release commit records in its GitOrigin-RevId trailer. This is the build
//                that upstream's publish job runs.
//
// The layout is the for_agents layout when the marker file named in the config exists. The
// script fails when the revision of a for_agents release is unknown. It never builds the
// devtools-frontend main branch, because that gives a runtime that the release did not ship.
//
// The config path can be overridden with FORK_BUILD_CONFIG. The work directory holds the
// devtools-frontend checkout and depot_tools. It can be overridden with --work-dir or
// FORK_BUILD_WORK_DIR. The default is a folder in RUNNER_TEMP, or in the system temp folder.
//
//   node .fork/build-runtime.mjs [--work-dir=<path>] [--dry-run]
//
// --dry-run prints the commands and runs none of the build commands.

import {execFileSync} from 'node:child_process';
import {existsSync, readFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join, resolve} from 'node:path';
import {parseArgs} from 'node:util';

const CONFIG_KEYS = [
  'upstreamUrl',
  'tagPrefix',
  'revisionTrailer',
  'forAgentsMarker',
  'outDir',
  'gnArgs',
];

export function readConfig(path) {
  const config = JSON.parse(readFileSync(path, 'utf8'));
  for (const key of CONFIG_KEYS) {
    if (typeof config[key] !== 'string' || config[key] === '') {
      throw new Error(`${path} must hold a non-empty string for "${key}".`);
    }
  }
  return config;
}

export function selectLayout(markerExists) {
  return markerExists ? 'for_agents' : 'standalone';
}

// `git log --format=%(trailers:key=<name>,valueonly)` prints one value per line, then a
// blank line. A revision is exactly 40 hexadecimal digits. Any other output is an error.
export function parseRevision(trailerOutput) {
  const lines = trailerOutput
    .split(/\r?\n/)
    .map(line => line.trim())
    .filter(Boolean);
  if (lines.length !== 1 || !/^[0-9a-f]{40}$/.test(lines[0])) {
    return undefined;
  }
  return lines[0];
}

function git(args, options = {}) {
  return execFileSync('git', args, {encoding: 'utf8', ...options});
}

function gitSucceeds(args) {
  try {
    git(args, {stdio: 'ignore'});
    return true;
  } catch {
    return false;
  }
}

// The release tag exists in the sync job. The bundle check on a pull request has a shallow
// clone of the fork and no upstream tag, so the script fetches the one tag that it needs.
function ensureTag(tag, config) {
  if (
    gitSucceeds(['rev-parse', '-q', '--verify', `refs/tags/${tag}^{commit}`])
  ) {
    return;
  }
  console.log(`build-runtime: fetching ${tag} from ${config.upstreamUrl}`);
  git(
    [
      'fetch',
      '--no-tags',
      '--depth=1',
      config.upstreamUrl,
      `refs/tags/${tag}:refs/tags/${tag}`,
    ],
    {stdio: 'inherit'},
  );
}

function resolveRevision(config) {
  const version = JSON.parse(readFileSync('package.json', 'utf8')).version;
  const tag = `${config.tagPrefix}${version}`;
  ensureTag(tag, config);
  const output = git([
    'log',
    '-1',
    `--format=%(trailers:key=${config.revisionTrailer},valueonly)`,
    `refs/tags/${tag}`,
  ]);
  const revision = parseRevision(output);
  if (revision === undefined) {
    throw new Error(
      `The commit of ${tag} has no valid ${config.revisionTrailer} trailer. ` +
        'The script cannot tell which devtools-frontend revision this release was built from.',
    );
  }
  return {tag, revision};
}

function main() {
  const {values} = parseArgs({
    options: {
      'work-dir': {type: 'string'},
      'dry-run': {type: 'boolean', default: false},
    },
  });
  const dryRun = values['dry-run'];
  const config = readConfig(
    process.env.FORK_BUILD_CONFIG ?? '.fork/build-config.json',
  );
  const workDir = resolve(
    values['work-dir'] ??
      process.env.FORK_BUILD_WORK_DIR ??
      join(process.env.RUNNER_TEMP || tmpdir(), 'fork-devtools-build'),
  );

  // A `.cmd` launcher, such as npm, needs a shell on Windows. A path with a space needs none.
  function run(command, args) {
    console.log(`build-runtime: ${command} ${args.join(' ')}`);
    if (!dryRun) {
      execFileSync(command, args, {
        stdio: 'inherit',
        shell: process.platform === 'win32' && command === 'npm',
      });
    }
  }

  const layout = selectLayout(existsSync(config.forAgentsMarker));
  console.log(`build-runtime: layout ${layout}`);

  if (layout === 'standalone') {
    run('npm', ['run', 'sync']);
    run('npm', ['run', 'build:release']);
    return;
  }

  const {tag, revision} = resolveRevision(config);
  console.log(
    `build-runtime: ${tag} is built from devtools-frontend ${revision}`,
  );
  const devtoolsDir = join(workDir, 'devtools-frontend');
  run('node', [
    'scripts/setup-devtools-frontend.ts',
    `--dest=${devtoolsDir}`,
    `--depot-tools=${join(workDir, 'depot_tools')}`,
    `--rev=${revision}`,
    `--out-dir=${config.outDir}`,
    `--gn-args=${config.gnArgs}`,
  ]);
  run('node', [
    'scripts/stage-npm-package.ts',
    `--devtools-dir=${devtoolsDir}`,
    `--out-dir=${config.outDir}`,
    '--dest=.',
  ]);
  // The same check that upstream's publish job runs on the staged package.
  run('node', ['scripts/verify-npm-package.js']);
}

// Fall back to argv comparison on Node <22.18 where import.meta.main is undefined.
const isMain =
  import.meta.main ??
  (process.argv[1] !== undefined &&
    resolve(process.argv[1]) === import.meta.filename);

if (isMain) {
  main();
}
