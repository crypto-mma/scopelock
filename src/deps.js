'use strict';

const { createLedger } = require('./core/ledger');
const { createGovernance } = require('./core/governance');

// Wire the core to any store + Jira adapter pair.
function buildDeps({ store, jira, clock, idGen }) {
  const ledger = createLedger({ store, clock });
  const governance = createGovernance({ store, jira, ledger, clock, idGen });
  return { store, jira, ledger, governance };
}

module.exports = { buildDeps };
