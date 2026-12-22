// SPDX-License-Identifier: Apache-2.0
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { fixture, inspect } = require('./engine.cjs');

function check(inputs) {
  const rows = inspect(inputs.master, inputs.cues, inputs.clips);
  return rows.map(row => {
    const key = ['exact', 'wrong-window', 'one-frame-late', 'channels-swapped'].includes(row.code)
      ? row.code : 'hold';
    return { ...row, rule: 'rules/' + key + '.md', citation: 'proof/' + key + '.cite.json' };
  });
}

function readBatch(master, manifest, dir) {
  const clips = new Map();
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (!/\.wav$/i.test(entry.name)) continue;
    if (!entry.isFile()) throw new Error('Expected a regular WAV file');
    clips.set(entry.name, fs.readFileSync(path.join(dir, entry.name)));
  }
  return { master: fs.readFileSync(master), cues: JSON.parse(fs.readFileSync(manifest, 'utf8')), clips };
}

if (require.main === module) {
  try {
    const args = process.argv.slice(2);
    const demo = args.length === 1 && args[0] === '--demo';
    if (!demo && args.length !== 3)
      throw new Error('Usage: node check.cjs --demo  OR  node check.cjs MASTER.wav CUES.json CLIPS_DIR');
    const rows = check(demo ? fixture() : readBatch(...args));
    console.log(JSON.stringify(rows, null, 2));
    if (!demo && rows.some(r => r.code !== 'exact')) process.exitCode = 1;
  } catch (err) {
    console.error('CueProof:', err.message);
    process.exitCode = 2;
  }
}
module.exports = { check };
