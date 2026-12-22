// SPDX-License-Identifier: Apache-2.0
'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { fixture } = require('./engine.cjs');
const { check } = require('./check.cjs');

test('one production batch, three outcomes and no source edits', t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cueproof-cli-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const { master, cues, clips } = fixture();
  const file = name => path.join(root, name);
  fs.mkdirSync(file('clips'));
  fs.writeFileSync(file('master.wav'), master);
  fs.writeFileSync(file('sheet.json'), JSON.stringify(cues));
  for (const [name, data] of clips) fs.writeFileSync(file('clips/' + name), data);
  const run = () => spawnSync(process.execPath,
    [path.join(__dirname, 'check.cjs'), 'master.wav', 'sheet.json', 'clips'],
    { cwd: root, encoding: 'utf8' });
  const result = run();
  assert.equal(result.status, 1);
  assert.deepEqual(JSON.parse(result.stdout), check(fixture()));
  for (const [name, data] of clips) assert.deepEqual(fs.readFileSync(file('clips/' + name)), data);

  for (const cue of cues) {
    const samples = master.subarray(44 + cue.start * 4, 44 + cue.end * 4);
    fs.writeFileSync(file('clips/' + cue.name), Buffer.concat([clips.get(cue.name).subarray(0,44), samples]));
  }
  assert.equal(run().status, 0);
  assert.deepEqual(fs.readFileSync(file('master.wav')), master);
  fs.writeFileSync(file('sheet.json'), '[]');
  assert.equal(run().status, 2);
});

test('correctly named silent stand-ins never inherit a confident diagnosis', () => {
  const f = fixture();
  f.clips.get('win.wav').fill(0, 44);
  const row = check(f).at(-1);
  assert.equal(row.code, 'different');
  assert.equal(row.citation, 'proof/hold.cite.json');
});
