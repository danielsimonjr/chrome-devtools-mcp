#!/usr/bin/env node
/**
 * @license
 * Copyright 2026 Google LLC
 * SPDX-License-Identifier: Apache-2.0
 */

// Fork-only. Proves that the committed plugin output equals a fresh build.
//
// Run it AFTER `npm run build:release`, `node .fork/sync-plugin-dir.mjs` and
// `node .fork/apply-patches.mjs`: it compares the files those commands left in place
// with the committed blobs (HEAD), byte for byte. The roots are the bundle, the skills
// and the generated manifests.
// It fails on:
//   - a tracked file whose bytes differ (prints the first differing offset),
//   - a tracked file that is missing,
//   - a new file that is not a source map (a new module the build emitted),
//   - an absolute module path that names a node_modules folder outside this repo
//     (a bundle that embedded a dependency resolved above the repo).
// Source maps are not committed, so they are ignored.
//
// On failure it restores the roots to HEAD: it runs `git checkout` on the tracked files and
// deletes every new file it reported. That is the only write this script makes, and it runs
// only after a failed compare. A passing run writes nothing.
//
// Roots and the suffix are defined once, here.

import {execFileSync} from 'node:child_process';
import {existsSync, readFileSync, rmSync} from 'node:fs';

const ROOTS = [
  'plugin/build',
  'plugin/skills',
  'plugin/.claude-plugin/plugin.json',
  '.claude-plugin/plugin.json',
  '.claude-plugin/marketplace.json',
];
const IGNORED_SUFFIX = '.map';
// The TypeScript build cache. It holds host-dependent state, the package and the plugin copy
// both exclude it, and no runtime code reads it. Its bytes are not compared.
const BUILD_CACHE_SUFFIX = '.tsbuildinfo';
const MAX_PRINTED = 20;
const SCANNED_EXT = /\.(c|m)?js$/;
// An absolute path (Windows drive or POSIX root) that goes through a node_modules folder.
const ABSOLUTE_NODE_MODULES =
  /(?<![A-Za-z0-9])(?:[A-Za-z]:[\\/]|\/(?:home|Users|root|opt|usr)\/)[^"'`\s]*node_modules[\\/]/g;
// Upstream Lighthouse build ids. They are rollup module-id comments that the vendored source
// src/third_party/lighthouse-devtools-mcp-bundle.js already carries in HEAD, so this build
// did not introduce them. Only this exact prefix is exempt; any other path still fails.
const ALLOWED_PREFIXES = ['replace-modules:/usr/local/google/home/'];

function gitBytes(args) {
  return execFileSync('git', args, {maxBuffer: 1 << 30});
}

function gitList(args) {
  return gitBytes(args).toString('utf8').split('\0').filter(Boolean);
}

const failures = [];
const fail = line => failures.push(line);

// 1. Every tracked file must equal its committed blob, byte for byte.
const tracked = gitList(['ls-files', '-z', '--', ...ROOTS]).filter(
  p => !p.endsWith(BUILD_CACHE_SUFFIX),
);
for (const p of tracked) {
  if (!existsSync(p)) {
    fail(`MISSING ${p}`);
    continue;
  }
  const committed = gitBytes(['show', `HEAD:${p}`]);
  const fresh = readFileSync(p);
  if (committed.equals(fresh)) {
    continue;
  }
  const n = Math.min(committed.length, fresh.length);
  let offset = 0;
  while (offset < n && committed[offset] === fresh[offset]) {
    offset++;
  }
  fail(
    `DIFF ${p} first differing byte at offset ${offset} ` +
      `(committed ${committed.length} bytes, fresh ${fresh.length} bytes)`,
  );
}

// 2. No new file, except source maps. Ignored and untracked files both count.
const created = [
  ...gitList([
    'ls-files',
    '-z',
    '--others',
    '--exclude-standard',
    '--',
    ...ROOTS,
  ]),
  ...gitList([
    'ls-files',
    '-z',
    '--others',
    '--ignored',
    '--exclude-standard',
    '--',
    ...ROOTS,
  ]),
];
for (const p of new Set(created)) {
  if (!p.endsWith(IGNORED_SUFFIX)) {
    fail(`NEW ${p}`);
  }
}

// 3. Scan the bundled JavaScript for absolute node_modules paths outside the repo.
for (const p of new Set(tracked)) {
  if (!SCANNED_EXT.test(p) || !existsSync(p)) {
    continue;
  }
  let text = readFileSync(p, 'utf8');
  for (const prefix of ALLOWED_PREFIXES) {
    text = text.split(prefix).join('');
  }
  for (const match of text.matchAll(ABSOLUTE_NODE_MODULES)) {
    fail(`OUTSIDE-NODE_MODULES ${p} names "${match[0]}..."`);
    break;
  }
}

// Put the roots back as HEAD has them: reset the tracked files, delete the new non-map files.
// Source maps are allowed by this check, so they are left in place.
function restoreRoots(newFiles) {
  try {
    execFileSync('git', ['checkout', '--', ...ROOTS], {stdio: 'ignore'});
    for (const p of newFiles) {
      rmSync(p, {force: true});
    }
    console.error(
      `restored ${ROOTS.join(' and ')} to HEAD; removed ${newFiles.size} new file(s)`,
    );
  } catch (err) {
    console.error(
      `RESTORE FAILED: ${err.message}. Run \`git checkout -- ${ROOTS.join(' ')}\` by hand.`,
    );
  }
}

if (failures.length > 0) {
  console.error(`check-bundle-content: ${failures.length} problem(s)`);
  for (const line of failures.slice(0, MAX_PRINTED)) {
    console.error(line);
  }
  if (failures.length > MAX_PRINTED) {
    console.error(`... ${failures.length - MAX_PRINTED} more`);
  }
  restoreRoots(new Set(created.filter(p => !p.endsWith(IGNORED_SUFFIX))));
  console.error(
    'The committed plugin is not a fresh build. To see the change, run `npm run build:release`, ' +
      '`node .fork/sync-plugin-dir.mjs` and `node .fork/apply-patches.mjs`, then ' +
      `\`git diff -- ${ROOTS.join(' ')}\`.`,
  );
  process.exit(1);
}

console.log(
  `check-bundle-content: OK, ${tracked.length} tracked files equal their committed bytes; no new non-map file.`,
);
