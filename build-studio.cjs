// SPDX-License-Identifier: Apache-2.0
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { fixture, inspect } = require('./engine.cjs');
const { master, cues, clips } = fixture();
const results = inspect(master, cues, clips);

// This player only needs the fixture's canonical 44-byte-header PCM16 stereo WAVs.
const sounds = [];
function sound(wav) {
  const data = wav.toString('base64');
  if (!sounds.includes(data)) sounds.push(data);
  return sounds.indexOf(data);
}
const rows = cues.map(({ name, start, end }, i) => {
  const expected = Buffer.concat([master.subarray(0, 44), master.subarray(44 + 4 * start, 44 + 4 * end)]);
  expected.writeUInt32LE(expected.length - 8, 4);
  expected.writeUInt32LE(expected.length - 44, 40);
  return { ...results[i], a: sound(expected), b: sound(clips.get(name)) };
});
const html = fs.readFileSync(path.join(__dirname, 'studio.template.html'), 'utf8');
fs.writeFileSync(process.argv[2] || path.join(__dirname, 'studio.html'),
  html.replace('/*FIXTURE*/', () => JSON.stringify({ rows, sounds, rate: master.readUInt32LE(24) })));
