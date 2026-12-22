// SPDX-License-Identifier: Apache-2.0
'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { inspect, fixture } = require('./engine.cjs');

// Tiny, hand-specified 8 kHz mono files exercise different paths from the
// stereo demonstrator. Include negative values and both PCM16 endpoints.
function mono(samples) {
  const data = Buffer.alloc(2 * samples.length);
  samples.forEach((value, i) => data.writeInt16LE(value, i * 2));
  const head = Buffer.from(
    '524946460000000057415645666d74201000000001000100401f0000803e0000020010006461746100000000',
    'hex');
  head.writeUInt32LE(36 + data.length, 4);
  head.writeUInt32LE(data.length, 40);
  return Buffer.concat([head, data]);
}

function riff(...chunks) {
  const file = Buffer.concat([Buffer.from('RIFF....WAVE'), ...chunks]);
  file.writeUInt32LE(file.length - 8, 4);
  return file;
}

const samples = [-32768, -2, 0, 32767, 10, 20, 30, 40];
const master = mono(samples);
const cues = [
  { name: 'a.wav', start: 0, end: 4 },
  { name: 'b.wav', start: 4, end: 8 }
];
const a = mono(samples.slice(0, 4));
const b = mono(samples.slice(4));
const first = clip => inspect(master, cues, new Map([['a.wav', clip]]))[0];

test('The four named cuts have identical lengths but only one is an exact export', () => {
  const f = fixture();
  const before = structuredClone([...f.clips]);
  assert.deepEqual(inspect(f.master, f.cues, f.clips), [
    { name: 'draw.wav', code: 'exact', frames: 14400, firstMismatch: null },
    { name: 'lock.wav', code: 'wrong-window', frames: 14400, firstMismatch: 1, source: 'draw.wav' },
    { name: 'deal.wav', code: 'one-frame-late', frames: 14400, firstMismatch: 0 },
    { name: 'win.wav', code: 'channels-swapped', frames: 14400, firstMismatch: 1 }
  ]);
  assert.deepEqual(structuredClone([...f.clips]), before);
  assert.deepEqual(f, fixture());
});

test('Recutting the synthetic master restores all four exact matches', () => {
  const f = fixture();
  const corrected = new Map();
  for (const { name, start, end } of f.cues) {
    const header = f.clips.get(name).subarray(0, 44);
    corrected.set(name, Buffer.concat([header, f.master.subarray(44 + start * 4, 44 + end * 4)]));
  }
  assert.deepEqual(inspect(f.master, f.cues, corrected).map(r => r.code), Array(4).fill('exact'));
});

test('The final right-channel byte can invalidate any matching pattern', () => {
  const f = fixture();
  for (const clip of f.clips.values()) clip[clip.length - 1] ^= 1;
  const rows = inspect(f.master, f.cues, f.clips);
  assert.deepEqual(rows.map(r => r.code), Array(4).fill('different'));
  assert.equal(rows[0].firstMismatch, 14399);
});

test('Chunk padding and metadata do not affect mono PCM comparison', () => {
  const junk = Buffer.from('4a554e4b0300000061626300', 'hex');
  const annotated = riff(junk, a.subarray(12, 36), junk, a.subarray(36), junk);
  assert.equal(first(annotated).code, 'exact');
  assert.equal(first(mono(samples.slice(1, 5))).code, 'one-frame-late');
  assert.equal(first(b).source, 'b.wav');
});

test('First mismatch is relative to the expected cut, including length differences', () => {
  for (const [values, frames, firstMismatch] of [
    [samples.slice(0, 3), 3, 3], [samples.slice(0, 5), 5, 4], [[-32768, -1], 2, 1], [[], 0, 0]
  ]) {
    assert.deepEqual(first(mono(values)), { name: 'a.wav', code: 'length', frames, firstMismatch });
  }
  const changed = Buffer.from(b);
  changed[48] ^= 1;
  assert.equal(inspect(master, cues, new Map([['b.wav', changed]]))[1].firstMismatch, 2);
});

test('Two other identical windows provide insufficient evidence to name one source', () => {
  const repeated = mono([...samples, ...samples.slice(4)]);
  const more = [...cues, { name: 'c.wav', start: 8, end: 12 }];
  const [row] = inspect(repeated, more, new Map([['a.wav', b]]));
  assert.equal(row.code, 'different');
  assert.equal(row.source, undefined);
});

test('Case-sensitive matching, missing clips, extra clips and unsorted cues', () => {
  const inputs = new Map([['A.wav', a], ['b.wav', b], ['bad.wav', Buffer.alloc(0)]]);
  const rows = inspect(master, [...cues].reverse(), inputs);
  assert.deepEqual(rows.map(r => [r.name, r.code, r.frames]), [
    ['b.wav', 'exact', 4], ['a.wav', 'missing', null],
    ['A.wav', 'extra', 4], ['bad.wav', 'extra', null]
  ]);
});

test('Sample rate or channel mismatch blocks sample comparisons', () => {
  const slower = Buffer.from(a);
  slower.writeUInt32LE(4000, 24);
  slower.writeUInt32LE(8000, 28);
  assert.deepEqual(first(slower), { name: 'a.wav', code: 'format', frames: 4, firstMismatch: null });
  const stereo = fixture().clips.get('draw.wav');
  stereo.writeUInt32LE(8000, 24);
  stereo.writeUInt32LE(32000, 28);
  assert.equal(first(stereo).code, 'format');
});

test('Malformed WAVs stop a master check and flag individual clips as format errors', () => {
  const fmt = a.subarray(12, 36);
  const data = a.subarray(36);
  const invalid = [
    Buffer.alloc(0), a.subarray(0, -1), riff(fmt), riff(data, fmt),
    riff(fmt, data, data), riff(fmt, fmt, data), riff(fmt, data, Buffer.from('oops')),
    riff(fmt, Buffer.from('64617461010000000000', 'hex')),
    riff(fmt, data, Buffer.from('4a554e4b0100000000', 'hex'))
  ];
  for (const offset of [0, 4, 8, 12, 16, 20, 22, 24, 28, 32, 34, 36, 40]) {
    const bad = Buffer.from(a);
    bad[offset] ^= 128;
    invalid.push(bad);
  }
  for (const file of invalid) {
    assert.throws(() => inspect(file, cues, new Map()), /Invalid PCM16 WAV/);
    assert.deepEqual(first(file), { name: 'a.wav', code: 'format', frames: null, firstMismatch: null });
  }
});

test('Invalid intervals, unsafe filenames, overlaps and duplicates fail before comparison', () => {
  const invalid = [
    [], [null], [cues[0], { ...cues[1], name: 'A.wav' }],
    [cues[1], { ...cues[0], end: 5 }],
    ...['../a.wav', '/x.wav', 'x\\a.wav', 'x.wav ', 'a.mp3', '.wav', 'a\0.wav']
      .map(name => [{ ...cues[0], name }]),
    ...[[-1, 2], [0, 9], [1, 1], [3, 2], [0, 1.5], ['0', 4], [NaN, 2], [1, Infinity]]
      .map(([start, end]) => [{ name: 'a.wav', start, end }])
  ];
  for (const set of invalid) assert.throws(() => inspect(master, set, new Map()));
  assert.throws(() => inspect(master, cues, {}), /Map/);
  assert.throws(() => inspect(master, cues, new Map([['a.wav', a], ['A.wav', b]])), /Duplicate/);
});
