'use strict';

const { deepClone } = require('../core/canonical');

// In-memory key-value store with the same contract as the Forge KVS adapter.
// Values are deep-cloned on the way in and out, like a real serializing store.
function createMemoryStore(seed = {}) {
  const data = new Map(Object.entries(seed).map(([k, v]) => [k, deepClone(v)]));
  return {
    async get(key) {
      return data.has(key) ? deepClone(data.get(key)) : undefined;
    },
    async set(key, value) {
      data.set(key, deepClone(value));
    },
    async setIfAbsent(key, value) {
      if (data.has(key)) return false;
      data.set(key, deepClone(value));
      return true;
    },
    async delete(key) {
      data.delete(key);
    },
    async list(prefix) {
      return [...data.keys()]
        .filter((key) => key.startsWith(prefix))
        .sort()
        .map((key) => ({ key, value: deepClone(data.get(key)) }));
    },
    // Test and benchmark hook: direct access to raw storage, used to simulate tampering.
    raw: data,
  };
}

module.exports = { createMemoryStore };
