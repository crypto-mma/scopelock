'use strict';

const { hashOf } = require('./canonical');

// Append-only, tamper-evident audit ledger.
// Storage layout (one small value per key, far below the 240 KiB KVS limit):
//   audit:meta          { count, headHash }
//   audit:00000000      first entry
//   audit:00000001      ...
// Each entry stores prevHash and entryHash = SHA-256(canonical JSON of the
// entry without entryHash). Editing, deleting or reordering any entry breaks
// the chain at a precise index.

const EVENT_TYPES = Object.freeze([
  'ALLOWED',
  'DENIED_OUT_OF_SCOPE',
  'BLOCKED_RELEASE_GATE',
  'STAGED',
  'APPROVED_APPLIED',
  'REJECTED',
  'ROLLED_BACK',
  'PARTIAL_ROLLBACK_WORKFLOW_LOCKED',
  'POLICY_UPDATED',
  'DEMO_SEEDED',
]);

const GENESIS_HASH = '0'.repeat(64);
const META_KEY = 'audit:meta';
const ENTRY_PREFIX = 'audit:';
const MAX_APPEND_ATTEMPTS = 8;

function entryKey(index) {
  return `${ENTRY_PREFIX}${String(index).padStart(8, '0')}`;
}

function computeEntryHash(entry) {
  const { entryHash, ...body } = entry;
  return hashOf(body);
}

function createLedger({ store, clock = () => new Date().toISOString() }) {
  async function readMeta() {
    return (await store.get(META_KEY)) || { count: 0, headHash: GENESIS_HASH };
  }

  async function append({ type, actor, subject = null, detail = {} }) {
    if (!EVENT_TYPES.includes(type)) throw new Error(`Unknown ledger event type: ${type}`);
    for (let attempt = 0; attempt < MAX_APPEND_ATTEMPTS; attempt += 1) {
      const meta = await readMeta();
      const body = { index: meta.count, ts: clock(), type, actor, subject, detail, prevHash: meta.headHash };
      const entry = { ...body, entryHash: hashOf(body) };
      if (await store.setIfAbsent(entryKey(entry.index), entry)) {
        await store.set(META_KEY, { count: entry.index + 1, headHash: entry.entryHash });
        return entry;
      }
      // A concurrent writer took this slot. Re-sync meta from the stored entry and retry.
      const existing = await store.get(entryKey(meta.count));
      await store.set(META_KEY, { count: meta.count + 1, headHash: existing.entryHash });
    }
    throw new Error('Ledger append failed after concurrent retries');
  }

  async function readAll() {
    const rows = await store.list(ENTRY_PREFIX);
    return rows
      .filter((row) => row.key !== META_KEY)
      .sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0))
      .map((row) => ({ storageKey: row.key, entry: row.value }));
  }

  async function verifyAuditChain() {
    const [rows, meta] = await Promise.all([readAll(), readMeta()]);
    return verifyRows(rows, meta);
  }

  async function recent(limit = 10) {
    const rows = await readAll();
    return rows.slice(-limit).map((row) => row.entry);
  }

  async function exportChain() {
    const [rows, meta] = await Promise.all([readAll(), readMeta()]);
    return { meta, entries: rows.map((row) => row.entry) };
  }

  return { append, verifyAuditChain, recent, exportChain, readAll };
}

// Pure verifier, usable on an exported JSON chain as well as on live storage.
// rows: [{ storageKey?, entry }] sorted by storage key.
function verifyRows(rows, meta) {
  let prevHash = GENESIS_HASH;
  for (let i = 0; i < rows.length; i += 1) {
    const { storageKey, entry } = rows[i];
    const fail = (reason, expectedHash, actualHash) => ({
      valid: false,
      length: rows.length,
      tamperedIndex: i,
      reason,
      expectedHash,
      actualHash,
      storageKey: storageKey || null,
    });

    if (!entry || typeof entry !== 'object') return fail('ENTRY_UNREADABLE', null, null);
    if (storageKey && storageKey !== entryKey(i)) {
      return fail('INDEX_GAP_OR_DELETION', entryKey(i), storageKey);
    }
    if (entry.index !== i) return fail('INDEX_MISMATCH_OR_REORDER', String(i), String(entry.index));
    if (entry.prevHash !== prevHash) return fail('PREV_HASH_MISMATCH', prevHash, entry.prevHash);
    const recomputed = computeEntryHash(entry);
    if (recomputed !== entry.entryHash) return fail('ENTRY_HASH_MISMATCH', recomputed, entry.entryHash);
    prevHash = entry.entryHash;
  }

  if (meta && (meta.count !== rows.length || meta.headHash !== prevHash)) {
    return {
      valid: false,
      length: rows.length,
      tamperedIndex: Math.min(rows.length, meta.count),
      reason: 'TAIL_TRUNCATED_OR_HEAD_MISMATCH',
      expectedHash: meta.headHash,
      actualHash: prevHash,
      storageKey: null,
    };
  }
  return { valid: true, length: rows.length, headHash: prevHash, tamperedIndex: null, reason: null };
}

function verifyExportedChain({ meta, entries }) {
  return verifyRows(entries.map((entry) => ({ entry })), meta);
}

module.exports = { createLedger, verifyRows, verifyExportedChain, computeEntryHash, entryKey, EVENT_TYPES, GENESIS_HASH, META_KEY };
