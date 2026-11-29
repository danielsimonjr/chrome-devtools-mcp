#!/usr/bin/env node
/**
 * @license
 * Copyright 2026 Google LLC
 * SPDX-License-Identifier: Apache-2.0
 */

// Fork-only. Refreshes plugin/ from the build output, so that a git-subdir plugin install
// copies only runtime files.
//
// Run it after `npm run build:release`. It asks npm which files the package ships
// (`npm pack --dry-run`), so the file set always equals the `files` list of package.json,
// including its negations. This script keeps no copy of that list.
//
// Mapping, defined once here:
//   <BUILD_OUTPUT>/...  ->  plugin/build/src/...
//   skills/...          ->  plugin/skills/...

import {execSync} from 'node:child_process';
import {cpSync, existsSync, mkdirSync, rmSync} from 'node:fs';
import {dirname, join} from 'node:path';

// The directory the upstream build writes. Upstream names it in package.json `files`.
const BUILD_OUTPUT = 'out/Default/gen/src';
const MAPPINGS = [
  {from: `${BUILD_OUTPUT}/`, to: 'plugin/build/src/'},
  {from: 'skills/', to: 'plugin/skills/'},
];

if (!existsSync(BUILD_OUTPUT)) {
  console.error(
    `sync-plugin-dir: ${BUILD_OUTPUT} does not exist. Run \`npm run build:release\` first.`,
  );
  process.exit(1);
}

// The command is a fixed string, so it needs no escaping. `.cmd` launchers need a shell on Windows.
// A lifecycle script can print text to stdout before the JSON. The JSON document is the part
// that starts at the first line that is only `[`.
const packOutput = execSync('npm pack --dry-run --json --ignore-scripts', {
  encoding: 'utf8',
  maxBuffer: 1 << 28,
});
const jsonStart = packOutput.search(/^\[\s*$/m);
if (jsonStart < 0) {
  console.error('sync-plugin-dir: `npm pack --json` printed no JSON array.');
  process.exit(1);
}
const packed = JSON.parse(packOutput.slice(jsonStart));
const shipped = packed[0].files.map(f => f.path);

for (const {from, to} of MAPPINGS) {
  const files = shipped.filter(p => p.startsWith(from));
  if (files.length === 0) {
    console.error(`sync-plugin-dir: npm ships no file under ${from}`);
    process.exit(1);
  }
  rmSync(to, {recursive: true, force: true});
  for (const p of files) {
    const dest = join(to, p.slice(from.length));
    mkdirSync(dirname(dest), {recursive: true});
    cpSync(p, dest);
  }
  console.log(`sync-plugin-dir: ${files.length} files ${from} -> ${to}`);
}
