'use strict';

// Forge KVS adapter. Same contract as memory-store.js.
// Loaded only inside the Forge runtime; tests never require @forge/kvs.
function createForgeStore(kvsModule = require('@forge/kvs')) {
  const { kvs, WhereConditions } = kvsModule;
  return {
    get: (key) => kvs.get(key),
    set: (key, value) => kvs.set(key, value),
    async setIfAbsent(key, value) {
      try {
        await kvs.set(key, value, { keyPolicy: 'FAIL_IF_EXISTS' });
        return true;
      } catch (error) {
        if (isAlreadyExists(error)) return false;
        throw error;
      }
    },
    delete: (key) => kvs.delete(key),
    async list(prefix) {
      const out = [];
      let cursor;
      do {
        let query = kvs.query().where('key', WhereConditions.beginsWith(prefix)).limit(100);
        if (cursor) query = query.cursor(cursor);
        const page = await query.getMany();
        out.push(...page.results.map((r) => ({ key: r.key, value: r.value })));
        cursor = page.nextCursor;
      } while (cursor);
      return out.sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
    },
  };
}

function isAlreadyExists(error) {
  const text = `${error && error.code} ${error && error.message}`.toUpperCase();
  return text.includes('EXIST') || text.includes('CONFLICT') || text.includes('412');
}

module.exports = { createForgeStore };
