#!/usr/bin/env node
/**
 * @license
 * Copyright 2026 Google LLC
 * SPDX-License-Identifier: Apache-2.0
 */

// Fork-only. Finishes a sync merge that `git merge --no-commit` left open.
//
// It resolves the paths that .fork/sync-policy.json names to the fork's side, then it fails
// when any other path is still in conflict. A conflict in any other file is a decision for a
// human, so it must stop the run and must never be guessed.
//
//   "ours"       Hand-kept files. A conflict takes the fork's copy. A modify/delete conflict
//                follows the fork: a file that the fork deleted stays deleted.
//   "oursTrees"  Directories that the fork keeps whole. Every file in the tree returns to the
//                pre-merge state, and every file that upstream added is removed. This holds
//                for .github/workflows because GITHUB_TOKEN cannot push a workflow change
//                (the `workflows` permission is not available to a workflow).
//
// The generated manifests need no merge at all: .fork/apply-patches.mjs rewrites them after
// the build, so "ours" only has to keep them valid JSON until then.
//
// The policy path can be overridden with FORK_SYNC_POLICY.

import {execFileSync} from 'node:child_process';
import {readFileSync} from 'node:fs';

const POLICY_PATH = process.env.FORK_SYNC_POLICY ?? '.fork/sync-policy.json';
// During `git merge --no-commit`, HEAD is still the fork's pre-merge commit.
const FORK_SIDE = 'HEAD';

function git(...args) {
  return execFileSync('git', args, {encoding: 'utf8', maxBuffer: 1 << 28});
}

function gitList(...args) {
  return git(...args)
    .split('\0')
    .filter(Boolean);
}

function stagesOf(path) {
  // Each entry reads `<mode> <object> <stage>\t<path>`.
  const stages = new Set();
  for (const entry of gitList('ls-files', '-u', '-z', '--', path)) {
    stages.add(Number(entry.split('\t')[0].split(' ')[2]));
  }
  return stages;
}

try {
  git('rev-parse', '-q', '--verify', 'MERGE_HEAD');
} catch {
  console.error('::error::no merge is in progress (MERGE_HEAD is missing)');
  process.exit(1);
}

const policy = JSON.parse(readFileSync(POLICY_PATH, 'utf8'));

for (const path of policy.ours ?? []) {
  const stages = stagesOf(path);
  if (stages.size === 0) {
    continue;
  }
  if (stages.has(2)) {
    git('checkout', '--ours', '--', path);
    git('add', '--', path);
    console.log(`resolved ${path}: kept the fork's copy`);
  } else {
    git('rm', '-q', '--', path);
    console.log(`resolved ${path}: the fork deleted it, so it stays deleted`);
  }
}

for (const tree of policy.oursTrees ?? []) {
  const touched = new Set([
    ...gitList('diff', '--cached', '--name-only', '-z', FORK_SIDE, '--', tree),
    ...gitList('ls-files', '-u', '-z', '--', tree).map(e => e.split('\t')[1]),
  ]);
  git('rm', '-r', '-q', '-f', '--ignore-unmatch', '--', tree);
  if (git('ls-tree', FORK_SIDE, '--', tree).trim() !== '') {
    git('checkout', FORK_SIDE, '--', tree);
  }
  for (const path of [...touched].sort()) {
    console.log(`resolved ${path}: ${tree} stays as the fork has it`);
  }
}

const unresolved = gitList('diff', '--name-only', '--diff-filter=U', '-z');
if (unresolved.length > 0) {
  console.error(
    '::error::unresolved conflicts in hand-written files. Resolve them by hand.',
  );
  for (const path of unresolved) {
    console.error(`  ${path}`);
  }
  process.exit(1);
}
console.log('no conflict is left');
