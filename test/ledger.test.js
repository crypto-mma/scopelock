'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createMemoryStore } = require('../src/adapters/memory-store');
const { createLedger, verifyExportedChain, computeEntryHash, entryKey, META_KEY, GENESIS_HASH } = require('../src/core/ledger');

async function filledLedger(n = 6) {
  const store = createMemoryStore();
  let t = 0;
  const ledger = createLedger({ store, clock: () => `2026-12-16T00:00:${String(t++).padStart(2, '0')}.000Z` });
  const types = ['ALLOWED', 'DENIED_OUT_OF_SCOPE', 'STAGED', 'APPROVED_APPLIED', 'REJECTED', 'ROLLED_BACK'];
  for (let i = 0; i < n; i += 1) await ledger.append({ type: types[i % types.length], actor: { kind: 'agent' }, subject: `DEMO-${i}`, detail: { i } });
  return { store, ledger };
}

test('entries link prevHash to the previous entryHash from genesis', async () => {
  const { ledger } = await filledLedger();
  const { entries, meta } = await ledger.exportChain();
  assert.equal(entries[0].prevHash, GENESIS_HASH);
  for (let i = 1; i < entries.length; i += 1) assert.equal(entries[i].prevHash, entries[i - 1].entryHash);
  assert.equal(meta.headHash, entries.at(-1).entryHash);
  assert.equal(computeEntryHash(entries[2]), entries[2].entryHash);
  assert.deepEqual((await ledger.verifyAuditChain()).valid, true);
});

test('unknown event types are refused', async () => {
  const { ledger } = await filledLedger(1);
  await assert.rejects(() => ledger.append({ type: 'WHATEVER', actor: {} }));
});

test('a 1-byte change in a middle entry is detected with index and hashes', async () => {
  const { store, ledger } = await filledLedger();
  const entry = store.raw.get(entryKey(3));
  entry.detail.i = 4; // single digit flip
  const v = await ledger.verifyAuditChain();
  assert.equal(v.valid, false);
  assert.equal(v.tamperedIndex, 3);
  assert.equal(v.reason, 'ENTRY_HASH_MISMATCH');
  assert.notEqual(v.expectedHash, v.actualHash);
});

test('re-hashing a tampered entry is caught at the next link', async () => {
  const { store, ledger } = await filledLedger();
  const entry = store.raw.get(entryKey(2));
  entry.subject = 'OPS-1';
  entry.entryHash = computeEntryHash(entry);
  const v = await ledger.verifyAuditChain();
  assert.equal(v.tamperedIndex, 3);
  assert.equal(v.reason, 'PREV_HASH_MISMATCH');
});

test('deleting an entry is detected as a gap', async () => {
  const { store, ledger } = await filledLedger();
  store.raw.delete(entryKey(2));
  const v = await ledger.verifyAuditChain();
  assert.equal(v.tamperedIndex, 2);
  assert.equal(v.reason, 'INDEX_GAP_OR_DELETION');
});

test('reordering two entries is detected', async () => {
  const { store, ledger } = await filledLedger();
  const a = store.raw.get(entryKey(1));
  store.raw.set(entryKey(1), store.raw.get(entryKey(4)));
  store.raw.set(entryKey(4), a);
  const v = await ledger.verifyAuditChain();
  assert.equal(v.tamperedIndex, 1);
  assert.equal(v.reason, 'INDEX_MISMATCH_OR_REORDER');
});

test('truncating the tail is detected through the head hash', async () => {
  const { store, ledger } = await filledLedger();
  store.raw.delete(entryKey(5));
  const v = await ledger.verifyAuditChain();
  assert.equal(v.valid, false);
  assert.equal(v.reason, 'TAIL_TRUNCATED_OR_HEAD_MISMATCH');
});

test('exported chains verify offline', async () => {
  const { ledger } = await filledLedger();
  const exported = JSON.parse(JSON.stringify(await ledger.exportChain()));
  assert.equal(verifyExportedChain(exported).valid, true);
  exported.entries[0].actor.kind = 'human';
  assert.equal(verifyExportedChain(exported).tamperedIndex, 0);
});

test('a concurrent writer that took the slot does not fork the chain', async () => {
  const { store, ledger } = await filledLedger(3);
  // Simulate stale meta: another writer appended entry 3 but meta still says count 3 -> 2.
  const meta = store.raw.get(META_KEY);
  const second = createLedger({ store, clock: () => '2026-12-16T00:01:00.000Z' });
  await second.append({ type: 'ALLOWED', actor: { kind: 'agent' } });
  store.raw.set(META_KEY, meta);
  await ledger.append({ type: 'STAGED', actor: { kind: 'agent' } });
  const v = await ledger.verifyAuditChain();
  assert.equal(v.valid, true);
  assert.equal(v.length, 5);
});

test('every value stays far below the 240 KiB KVS per-key limit', async () => {
  const { store } = await filledLedger(20);
  for (const [, value] of store.raw) assert.ok(JSON.stringify(value).length < 240 * 1024);
});
