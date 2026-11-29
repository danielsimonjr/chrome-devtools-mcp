#!/usr/bin/env node
/**
 * @license
 * Copyright 2026 Google LLC
 * SPDX-License-Identifier: Apache-2.0
 */

// Fork-only. Proves that the plugin directory starts as an MCP server from an isolated copy.
//
// A test inside the repository proves nothing: node resolves a missing package from the
// repository's node_modules, so a bundle that is not self-contained still passes. This script
// copies plugin/ to a temporary directory with no node_modules on any ancestor, which is what a
// plugin cache clone looks like. It starts the server with the exact command and arguments from
// plugin/.claude-plugin/plugin.json, sends an MCP `initialize` request and waits for the reply.
//
// Exit code 0: the reply names a serverInfo. Any other outcome exits 1 and prints stderr.

import {spawn} from 'node:child_process';
import {cpSync, mkdtempSync, readFileSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';

const PLUGIN_DIR = 'plugin';
const MANIFEST = `${PLUGIN_DIR}/.claude-plugin/plugin.json`;
const TIMEOUT_MS = 60_000;
const MAX_STDERR = 4000;
const REQUEST = {
  jsonrpc: '2.0',
  id: 1,
  method: 'initialize',
  params: {
    protocolVersion: '2024-11-05',
    capabilities: {},
    clientInfo: {name: 'fork-smoke-test', version: '0'},
  },
};

const server = Object.values(
  JSON.parse(readFileSync(MANIFEST, 'utf8')).mcpServers,
)[0];
const root = mkdtempSync(join(tmpdir(), 'fork-smoke-'));
cpSync(PLUGIN_DIR, root, {recursive: true});
const args = server.args.map(a => a.replaceAll('${CLAUDE_PLUGIN_ROOT}', root));

const child = spawn(server.command, args, {
  cwd: root,
  env: {...process.env, ...server.env},
  stdio: ['pipe', 'pipe', 'pipe'],
});

let stdout = '';
let stderr = '';
let finished = false;

function finish(ok, message) {
  if (finished) {
    return;
  }
  finished = true;
  clearTimeout(timer);
  // On Windows the server holds its working directory until it exits, so the
  // directory goes only after the exit event. A failed cleanup is reported, not fatal.
  const cleanupAndReport = () => {
    try {
      rmSync(root, {
        recursive: true,
        force: true,
        maxRetries: 10,
        retryDelay: 200,
      });
    } catch (err) {
      console.error(`smoke-test: could not remove ${root}: ${err.message}`);
    }
    if (ok) {
      console.log(`smoke-test: OK, ${message}`);
      process.exit(0);
    }
    console.error(`smoke-test: FAILED, ${message}`);
    console.error(`--- stdout ---\n${stdout.slice(0, MAX_STDERR)}`);
    console.error(`--- stderr ---\n${stderr.slice(0, MAX_STDERR)}`);
    process.exit(1);
  };
  if (child.exitCode === null && child.signalCode === null) {
    child.once('exit', cleanupAndReport);
    child.kill();
  } else {
    cleanupAndReport();
  }
}

const timer = setTimeout(
  () => finish(false, `no initialize reply within ${TIMEOUT_MS} ms`),
  TIMEOUT_MS,
);

child.stdout.on('data', chunk => {
  stdout += chunk;
  // The last element is an unfinished line, so it is not parsed yet.
  const complete = stdout.split('\n').slice(0, -1);
  const line = complete.find(l => l.includes('"serverInfo"'));
  if (line) {
    const info = JSON.parse(line).result.serverInfo;
    finish(
      true,
      `isolated copy answered initialize as ${info.name} ${info.version}`,
    );
  }
});
child.stderr.on('data', chunk => {
  stderr += chunk;
});
child.on('error', err => finish(false, `could not start: ${err.message}`));
child.on('exit', code =>
  finish(false, `server exited with code ${code} before it answered`),
);

child.stdin.write(JSON.stringify(REQUEST) + '\n');
