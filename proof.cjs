// SPDX-License-Identifier: Apache-2.0
// Rebuild in isolation, ask a real local MCP server for each rule, then
// verify both the live answers and the checked-in portable receipts.
'use strict';
const fs = require('node:fs');
const { resolve, join } = require('node:path');
const { tmpdir } = require('node:os');
const { spawn, execFileSync, spawnSync } = require('node:child_process');
const { createInterface } = require('node:readline');
const { createHash } = require('node:crypto');
const assert = require('node:assert/strict');
const { fixture } = require('./engine.cjs');
const { check } = require('./check.cjs');

const root = __dirname;
const output = join(root, 'proof');
const write = process.argv[2] === '--write';
const read = file => JSON.parse(fs.readFileSync(file, 'utf8'));
const save = (file, data) => fs.writeFileSync(file, JSON.stringify(data, null, 2) + '\n');
const digest = file => createHash('sha256').update(fs.readFileSync(file)).digest('hex');
const exe = (pkg, name) => join(root, 'node_modules', '@knolo', pkg, 'bin', name + '.mjs');
const box = exe('box', 'knolo-box');
const cli = exe('cli', 'knolo');
const mcp = exe('mcp', 'knolo-mcp');
const run = (...args) => JSON.parse(execFileSync(process.execPath, args, { encoding: 'utf8', timeout: 20000 }));
const phrases = {
  exact: 'Lossless cue match',
  'wrong-window': 'Substituted take',
  'one-frame-late': 'Late boundary',
  'channels-swapped': 'Reversed stereo',
  hold: 'Unresolved delivery'
};

function build(temp) {
  const source = join(temp, 'rules');
  fs.mkdirSync(source);
  // Only copy these five original notes. No user directories or audio.
  for (const key of Object.keys(phrases)) {
    fs.copyFileSync(join(root, 'rules', key + '.md'), join(source, key + '.md'));
  }
  const cfg = join(temp, 'box.json');
  const dir = join(temp, 'box');
  const shared = join(temp, 'shared');
  save(cfg, {
    output: dir, grokHome: join(temp, 'empty'), agentId: 'box', autoRebuild: false,
    scopes: { files: { roots: [source] }, skills: { roots: [] },
      memory: { roots: [] }, transcripts: { roots: [] } }
  });
  const status = run(box, 'build', '--config', cfg);
  assert.deepEqual(status.map(s => s.id), ['files']);
  assert.ok(status[0].pinMatches && !status[0].stale);
  const report = run(box, 'export', '--config', cfg, '--out', shared, '--license', 'Apache-2.0');
  assert.deepEqual(report.findings, []);
  assert.equal(report.images.length, 1);
  const { sha256, stateRoot, chunks } = report.images[0];
  const pack = join(shared, 'files.v5');
  assert.equal(chunks, Object.keys(phrases).length);
  assert.equal(digest(pack), sha256);
  const pins = { sha256, stateRoot };
  if (write) {
    fs.mkdirSync(output, { recursive: true });
    fs.copyFileSync(pack, join(output, 'files.v5'));
    save(join(output, 'pin.json'), pins);
    fs.copyFileSync(join(dir, 'policy.json'), join(output, 'policy.json'));
  }
  assert.deepEqual(pins, read(join(output, 'pin.json')));
  assert.equal(digest(join(output, 'files.v5')), sha256);
  assert.deepEqual(read(join(output, 'policy.json')), read(join(dir, 'policy.json')));
  const config = join(temp, 'mount.json');
  save(config, { agentId: 'box', auditDir: join(temp, 'audit'), mounts: [
    { id: 'files', path: pack, ...pins, principal: 'box:reader',
      agents: ['box'], policyPath: join(output, 'policy.json') }
  ] });
  return { config, pack, pins };
}

async function withServer(config, callback) {
  const child = spawn(process.execPath, [mcp, '--config', config], { stdio: ['pipe', 'pipe', 'inherit'] });
  const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
  let serial = 0;
  const timer = setTimeout(() => child.kill(), 60000);
  async function send(method, params, notify = false) {
    const id = notify ? undefined : ++serial;
    child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n');
    if (notify) return;
    for (;;) {
      const line = await lines.next();
      assert.ok(!line.done, 'MCP server exited before replying');
      const response = JSON.parse(line.value);
      if (response.id === undefined) continue;
      assert.equal(response.id, id);
      assert.ok(!response.error, JSON.stringify(response.error));
      return response.result;
    }
  }
  try {
    await send('initialize', { protocolVersion: '2025-11-25', capabilities: {},
      clientInfo: { name: 'cueproof', version: '1.0.0' } });
    await send('notifications/initialized', {}, true);
    await callback(async (name, args = {}) => {
      const result = await send('tools/call', { name, arguments: args });
      assert.ok(!result.isError, JSON.stringify(result.content));
      return result.structuredContent;
    });
  } finally {
    clearTimeout(timer);
    child.stdin.end();
    child.kill();
  }
}

function replay(bundle, pack, pins, hit, query) {
  const data = read(bundle);
  assert.equal(data.receipt.query, query);
  assert.equal(data.receipt.hitCount, 1);
  assert.equal(data.receipt.queryResult.hits[0].objectId, hit.objectId);
  assert.equal(data.receipt.queryResult.resultRoot, hit.resultRoot);
  const verify = run(cli, 'receipt', 'verify', bundle, '--pack', pack);
  assert.ok(verify.ok && verify.redactedCaller && verify.decision === 'allow');
  assert.equal(verify.integrity, 'record-and-replay');
  assert.equal(verify.byteSha256, pins.sha256);
  assert.equal(verify.stateRoot, pins.stateRoot);
  const cite = run(cli, 'receipt', 'cite', bundle, '--pack', pack);
  assert.equal(cite.version, 'knolo-verified-answer-v1');
  assert.equal(cite.bundleSha256, 'sha256-' + digest(bundle));
  assert.deepEqual(cite.pack, { byteSha256: pins.sha256, stateRoot: pins.stateRoot });
  return { verify, cite };
}

async function prove(temp) {
  const { config, pack, pins } = build(temp);
  const rows = check(fixture());
  const broken = fixture();
  broken.clips.delete('draw.wav');
  rows.push(check(broken)[0]);
  assert.deepEqual(rows.map(r => r.code), ['exact', 'wrong-window', 'one-frame-late', 'channels-swapped', 'missing']);
  const report = [];
  await withServer(config, async call => {
    const status = await call('knolo_status');
    assert.equal(status.mounts.length, 1);
    assert.equal(status.mounts[0].stateRoot, pins.stateRoot);
    assert.ok((await call('knolo_verify')).results[0].valid);
    for (const row of rows) {
      const key = row.code === 'missing' ? 'hold' : row.code;
      assert.equal(row.rule, 'rules/' + key + '.md');
      assert.equal(row.citation, 'proof/' + key + '.cite.json');
      const query = '"' + phrases[key] + '"';
      const search = await call('knolo_search', { query, imageIds: ['files'] });
      assert.equal(search.hits.length, 1);
      const hit = search.hits[0];
      const { imageId, objectId, stateRoot, receiptId } = hit;
      assert.equal(hit.match, 'all');
      assert.equal(stateRoot, pins.stateRoot);
      const result = await call('knolo_get', { imageId, stateRoot, objectId });
      assert.ok(result.content.startsWith('source: ' + row.rule + '\n'));
      assert.equal(result.content.split('\n').slice(3).join('\n').trim(),
        fs.readFileSync(join(root, row.rule), 'utf8').trim());
      const fresh = join(temp, key + '.json');
      run(cli, 'receipt', 'export', receiptId, '--config', config, '--redact', '--out', fresh);
      const live = replay(fresh, pack, pins, hit, query);
      const file = suffix => join(output, key + '.' + suffix + '.json');
      if (write) {
        fs.copyFileSync(fresh, file('receipt'));
        save(file('verify'), live.verify);
        save(file('cite'), live.cite);
      }
      const prior = replay(file('receipt'), pack, pins, hit, query);
      assert.deepEqual(read(file('verify')), prior.verify);
      assert.deepEqual(read(file('cite')), prior.cite);
      report.push({ scenario: key === 'hold' ? 'omit draw.wav' : 'four exports', ...row, query, objectId,
        receiptId: prior.verify.receiptId, bundleSha256: prior.cite.bundleSha256 });
      console.log(key, '✓ fresh + archived replay and citation');
    }
  });
  const ledger = join(output, 'report.json');
  if (write) save(ledger, report);
  assert.deepEqual(read(ledger), report);
  // An authentic receipt for a different rule must fail the application-level binding.
  assert.throws(() => replay(join(output,'exact.receipt.json'), pack, pins,
    { objectId: report[2].objectId }, report[2].query), { code: 'ERR_ASSERTION' });
  const bytes = fs.readFileSync(pack);
  bytes[bytes.length - 1] ^= 1;
  const damaged = join(temp, 'changed.v5');
  fs.writeFileSync(damaged, bytes);
  for (const cmd of ['verify', 'cite']) {
    const bad = spawnSync(process.execPath, [cli, 'receipt', cmd, join(output, 'exact.receipt.json'),
      '--pack', damaged], { encoding: 'utf8', timeout: 15000 });
    assert.ok(!bad.error && bad.status > 0);
    if (cmd === 'cite') assert.equal(bad.stdout.trim(), '');
  }
  console.log('✓ rejected an unrelated receipt and a modified pack');
}
const temp = fs.mkdtempSync(join(tmpdir(), 'cueproof-'));
prove(temp).catch(err => { console.error(err); process.exitCode = 1; })
  .finally(() => fs.rmSync(temp, { recursive: true, force: true }));
