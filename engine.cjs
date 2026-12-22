// SPDX-License-Identifier: Apache-2.0
'use strict';

// A frame contains *all* channels at one instant. Keep the interleaved PCM
// bytes intact, ignoring container metadata. No decoding to floating point,
// resampling, similarity threshold or waveform fingerprint is involved.
function parseWav(bytes) {
  const fail = reason => { throw new Error('Invalid PCM16 WAV: ' + reason); };
  const tag = offset => bytes.toString('latin1', offset, offset + 4);
  if (!Buffer.isBuffer(bytes) || bytes.length < 12 ||
      tag(0) !== 'RIFF' || tag(8) !== 'WAVE' ||
      bytes.readUInt32LE(4) !== bytes.length - 8) fail('RIFF header or size');

  let format, pcm;
  for (let at = 12; at < bytes.length;) {
    if (bytes.length - at < 8) fail('partial chunk header');
    const id = tag(at);
    const size = bytes.readUInt32LE(at + 4);
    const begin = at + 8;
    const end = begin + size;
    at = end + (size & 1); // RIFF chunks are word aligned.
    if (at > bytes.length) fail('truncated chunk or padding');
    if (id === 'fmt ') {
      if (format || !(size === 16 || (size === 18 && bytes.readUInt16LE(begin + 16) === 0)))
        fail('duplicate or unsupported fmt chunk');
      const channels = bytes.readUInt16LE(begin + 2);
      const rate = bytes.readUInt32LE(begin + 4);
      const stride = channels * 2;
      if (bytes.readUInt16LE(begin) !== 1 || bytes.readUInt16LE(begin + 14) !== 16 ||
          (channels !== 1 && channels !== 2) || rate === 0 ||
          bytes.readUInt16LE(begin + 12) !== stride ||
          bytes.readUInt32LE(begin + 8) !== rate * stride) fail('unsupported or inconsistent format');
      format = { channels, rate, stride };
    } else if (id === 'data') {
      if (!format || pcm || size % format.stride !== 0) fail('misplaced, duplicate or unaligned data');
      pcm = bytes.subarray(begin, end);
    }
  }
  if (!pcm) fail('missing data chunk');
  return { ...format, pcm, frames: pcm.length / format.stride };
}

function checkNames(names) {
  const seen = new Set();
  for (const name of names) {
    if (typeof name !== 'string' || name.trim() !== name || !/^.+\.wav$/i.test(name) ||
        /[\x00-\x1f\x7f\\/:*?"<>|]/.test(name) || name.startsWith('.'))
      throw new Error('Expected a plain WAV filename');
    const key = name.normalize('NFC').toLowerCase();
    if (seen.has(key)) throw new Error('Duplicate WAV filename: ' + name);
    seen.add(key);
  }
}

function validate(cues, frames, clips) {
  if (!Array.isArray(cues) || !cues.length || !(clips instanceof Map))
    throw new TypeError('Expected nonempty cue array and a Map of clips');
  checkNames(cues.map(cue => cue?.name));
  checkNames(clips.keys());
  for (const { start, end } of cues) {
    if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) ||
        start < 0 || start >= end || end > frames) throw new Error('Invalid cue interval');
  }
  const ordered = [...cues].sort((a, b) => a.start - b.start);
  for (let i = 1; i < ordered.length; i++) {
    if (ordered[i].start < ordered[i - 1].end) throw new Error('Overlapping cues');
  }
}

function swapped(expected, actual) {
  for (let i = 0; i < actual.length; i += 4) {
    if (actual.readInt16LE(i) !== expected.readInt16LE(i + 2) ||
        actual.readInt16LE(i + 2) !== expected.readInt16LE(i)) return false;
  }
  return true;
}

// Offsets and firstMismatch are zero-based. For unequal lengths a missing
// or surplus frame counts as a difference. null means no comparable frame.
// A diagnostic identifies a byte pattern, never the editor's intent.
function inspect(master, cues, clips) {
  const ref = parseWav(master);
  validate(cues, ref.frames, clips);
  const slice = ({ start, end }) => ref.pcm.subarray(start * ref.stride, end * ref.stride);
  const wanted = new Map(cues.map(cue => [cue.name, slice(cue)]));
  const report = cues.map(({ name, start, end }) => {
    const row = { name, code: 'missing', frames: null, firstMismatch: null };
    if (!clips.has(name)) return row;
    let actual;
    try { actual = parseWav(clips.get(name)); }
    catch { return { ...row, code: 'format' }; }
    row.frames = actual.frames;
    if (actual.rate !== ref.rate || actual.channels !== ref.channels) return { ...row, code: 'format' };
    const expected = wanted.get(name);
    const got = actual.pcm;
    if (got.equals(expected)) return { ...row, code: 'exact' };
    let i = 0;
    while (i < Math.min(expected.length, got.length) && expected[i] === got[i]) i++;
    row.firstMismatch = Math.floor(i / ref.stride);
    if (actual.frames !== end - start) return { ...row, code: 'length' };

    // Avoid attributing identical samples to an arbitrary source. Report a
    // specific explanation only when exactly one tested pattern matches.
    const matches = [];
    if (end < ref.frames && got.equals(slice({ start: start + 1, end: end + 1 })))
      matches.push({ code: 'one-frame-late' });
    if (ref.channels === 2 && swapped(expected, got)) matches.push({ code: 'channels-swapped' });
    for (const [source, candidate] of wanted) {
      if (got.equals(candidate)) matches.push({ code: 'wrong-window', source });
    }
    return { ...row, ...(matches.length === 1 ? matches[0] : { code: 'different' }) };
  });
  for (const [name, file] of clips) {
    if (wanted.has(name)) continue;
    let frames = null;
    try { frames = parseWav(file).frames; } catch { /* Extra even when unreadable. */ }
    report.push({ name, code: 'extra', frames, firstMismatch: null });
  }
  return report;
}

function stereoWav(pcm) {
  const header = Buffer.alloc(44);
  header.write('RIFF');
  header.writeUInt32LE(36 + pcm.length, 4);
  header.write('WAVEfmt ', 8);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(2, 22);
  header.writeUInt32LE(48000, 24);
  header.writeUInt32LE(192000, 28);
  header.writeUInt16LE(4, 32);
  header.writeUInt16LE(16, 34);
  header.write('data', 36);
  header.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([header, pcm]);
}

function fixture() {
  // Original miniature score. Each voice gives onset in seconds, pitch in Hz,
  // pitch sweep in Hz per second, decay, gain and stereo position.
  const score = [
    ['draw.wav', [0, 490, 1490, 11, .52, -.34], [.060, 880, 60, 16, .26, .42]],
    ['lock.wav', [0, 660, -900, 39, .49, .22], [.053, 330, -170, 18, .58, -.29]],
    ['deal.wav', [0, 587, -80, 23, .52, -.51], [.080, 784, 120, 15, .49, .44]],
    ['win.wav', [0, 587, 0, 12, .39, -.5], [.055, 740, 0, 12, .37, .5],
                [.110, 880, 0, 12, .37, -.2], [.165, 1175, 0, 14, .32, .32]]
  ];
  const n = 14400;
  const pcm = Buffer.alloc(score.length * n * 4);
  const cues = score.map(([name, ...notes], index) => {
    const start = index * n;
    for (let frame = 0; frame < n; frame++) {
      let left = 0, right = 0;
      for (const [onset, hz, sweep, decay, gain, pan] of notes) {
        const t = frame / 48000 - onset;
        if (t <= 0) continue;
        const phase = Math.PI * 2 * t * (hz + sweep * t / 2);
        const env = gain * Math.exp(-decay * t) * Math.min(1, t * 450, (n - 1 - frame) / 950);
        const voice = env * (Math.sin(phase) + .14 * Math.sin(2.01 * phase));
        left += voice * Math.sqrt((1 - pan) / 2);
        right += voice * Math.sqrt((1 + pan) / 2);
      }
      pcm.writeInt16LE(Math.round(32767 * left), 4 * (start + frame));
      pcm.writeInt16LE(Math.round(32767 * right), 4 * (start + frame) + 2);
    }
    return { name, start, end: start + n };
  });
  const cut = start => stereoWav(pcm.subarray(start * 4, (start + n) * 4));
  const win = cut(n * 3);
  for (let i = 44; i < win.length; i += 4) {
    const left = win.readInt16LE(i);
    win.writeInt16LE(win.readInt16LE(i + 2), i);
    win.writeInt16LE(left, i + 2);
  }
  return { master: stereoWav(pcm), cues, clips: new Map([
    ['draw.wav', cut(0)], ['lock.wav', cut(0)], ['deal.wav', cut(2 * n + 1)], ['win.wav', win]
  ]) };
}

module.exports = { inspect, fixture };
