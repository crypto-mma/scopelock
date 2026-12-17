'use strict';

const { createHash } = require('node:crypto');

// Deterministic JSON: object keys sorted, no whitespace, undefined dropped.
// Two structurally equal values always serialize to the same bytes, which is
// what makes ledger hashes and rollback comparisons byte-exact.
function canonicalJson(value) {
  return JSON.stringify(sortDeep(value));
}

function sortDeep(value) {
  if (Array.isArray(value)) return value.map(sortDeep);
  if (value && typeof value === 'object') {
    const out = {};
    for (const key of Object.keys(value).sort()) {
      if (value[key] !== undefined) out[key] = sortDeep(value[key]);
    }
    return out;
  }
  return value;
}

function sha256Hex(text) {
  return createHash('sha256').update(text, 'utf8').digest('hex');
}

function hashOf(value) {
  return sha256Hex(canonicalJson(value));
}

function deepClone(value) {
  return value === undefined ? undefined : JSON.parse(JSON.stringify(value));
}

module.exports = { canonicalJson, sha256Hex, hashOf, deepClone };
