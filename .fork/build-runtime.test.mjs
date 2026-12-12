/**
 * @license
 * Copyright 2026 Google LLC
 * SPDX-License-Identifier: Apache-2.0
 */

// Fork-only. Run with `node --test .fork/build-runtime.test.mjs`. Do not point the runner at the
// directory: it would run every script in it, and the smoke test starts a server.

import assert from 'node:assert/strict';
import {mkdtempSync, rmdirSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {after, describe, it} from 'node:test';

import {parseRevision, readConfig, selectLayout} from './build-runtime.mjs';

const SHA = '7f11eaf713bd15f733cc967e20df5dedd4485a24';

describe('parseRevision', () => {
  it('accepts one 40-digit revision', () => {
    assert.equal(parseRevision(`${SHA}\n\n`), SHA);
    assert.equal(parseRevision(`${SHA}\r\n`), SHA);
  });

  it('rejects a commit without the trailer', () => {
    assert.equal(parseRevision(''), undefined);
    assert.equal(parseRevision('\n\n'), undefined);
  });

  it('rejects a value that is not a full revision', () => {
    assert.equal(parseRevision('main\n'), undefined);
    assert.equal(parseRevision(`${SHA.slice(0, 12)}\n`), undefined);
    assert.equal(parseRevision(`${SHA.toUpperCase()}\n`), undefined);
  });

  it('rejects two values, so a wrong pick cannot happen', () => {
    assert.equal(parseRevision(`${SHA}\n${SHA}\n`), undefined);
  });
});

describe('selectLayout', () => {
  it('follows the marker file', () => {
    assert.equal(selectLayout(true), 'for_agents');
    assert.equal(selectLayout(false), 'standalone');
  });
});

describe('readConfig', () => {
  const dir = mkdtempSync(join(tmpdir(), 'build-config-test-'));
  const path = join(dir, 'config.json');
  const complete = {
    upstreamUrl: 'https://example.invalid/repo.git',
    tagPrefix: 'v',
    revisionTrailer: 'Rev-Id',
    forAgentsMarker: 'marker.ts',
    outDir: 'out/Default',
    gnArgs: 'is_debug=false',
  };

  it('reads a complete config', () => {
    writeFileSync(path, JSON.stringify(complete));
    assert.deepEqual(readConfig(path), complete);
  });

  it('fails loudly on a missing key and names it', () => {
    const {gnArgs: _omitted, ...partial} = complete;
    writeFileSync(path, JSON.stringify(partial));
    assert.throws(() => readConfig(path), /"gnArgs"/);
  });

  it('fails on an empty value', () => {
    writeFileSync(path, JSON.stringify({...complete, tagPrefix: ''}));
    assert.throws(() => readConfig(path), /"tagPrefix"/);
  });

  it('fails when the file is missing', () => {
    assert.throws(() => readConfig(join(dir, 'absent.json')));
  });

  after(() => {
    rmSync(path, {force: true});
    rmdirSync(dir);
  });
});
