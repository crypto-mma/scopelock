import React, { useEffect, useState } from 'react';
import ForgeReconciler, {
  Box,
  Button,
  ButtonGroup,
  Code,
  CodeBlock,
  DynamicTable,
  EmptyState,
  Heading,
  Icon,
  Inline,
  List,
  ListItem,
  LoadingButton,
  Lozenge,
  Modal,
  ModalBody,
  ModalFooter,
  ModalHeader,
  ModalTitle,
  ModalTransition,
  SectionMessage,
  Spinner,
  Stack,
  Tab,
  TabList,
  TabPanel,
  Tabs,
  Text,
  Textfield,
  Toggle,
  Tooltip,
  xcss,
} from '@forge/react';
import { invoke } from '@forge/bridge';
import {
  ChangeRows,
  StatusBadge,
  cardDivider,
  focusCard,
  formatAgent,
  formatHuman,
  formatNotice,
  formatProjectList,
  listRow,
  proposalChangeNoun,
  shortHash,
  shortTime,
  statusInfo,
  summarizeChecks,
  utc,
} from './shared';

// ScopeLock Hub (jira:projectPage): headline, summary strip, single focus
// approval card (or EmptyState), 4 tabs, and Audit Ledger Modal.

const pageShell = xcss({ maxWidth: '880px' });
const tabBody = xcss({ paddingBlockStart: 'space.200' });
const responsiveSlot = xcss({
  minWidth: '100%',
  flexGrow: 1,
  '@media (min-width: 48rem)': {
    minWidth: 'size.100',
    flexGrow: 0,
  },
});

const blockedReasonText = (entry) => {
  const detail = entry.detail || {};
  const reasons = detail.reasons || [];
  const blockers = detail.blockers || [];
  if (entry.type === 'DENIED_OUT_OF_SCOPE') {
    if (reasons.includes('PROJECT_NOT_ALLOWED')) return 'tried to edit a project outside the allowed list';
    if (reasons.includes('BULK_NOT_ALLOWED')) return 'tried a bulk edit';
    if (reasons.includes('FORBIDDEN_ACTION')) return 'tried a forbidden action (delete)';
    if (reasons.includes('ISSUE_TYPE_NOT_ALLOWED')) return 'tried to edit a restricted issue type';
    if (reasons.includes('FIELD_NOT_ALLOWED')) return 'tried to edit a restricted field';
    if (reasons.includes('READ_ONLY_MODE')) return 'tried to write while read-only mode is on';
    if (reasons.includes('HUMAN_REQUIRED')) return 'tried an action that requires a human reviewer';
    return 'was blocked by scope rules';
  }
  if (entry.type === 'BLOCKED_RELEASE_GATE') {
    if (blockers.some((b) => String(b).startsWith('UNRESOLVED_BLOCKER'))) return 'tried to close an issue with an open blocker';
    if (blockers.some((b) => String(b).startsWith('MISSING_ACCEPTANCE_CRITERIA'))) return 'tried to close an issue missing acceptance criteria';
    if (blockers.some((b) => String(b).startsWith('OPEN_CRITICAL_BUG'))) return 'tried to close an issue with an open critical bug';
    return 'tried to move an issue blocked by release rules';
  }
  return 'was blocked by ScopeLock rules';
};

const ActivitySentence = ({ entry, proposal }) => {
  const detail = entry.detail || {};
  const proposer = detail.proposer || (proposal && proposal.proposer);
  const agent = formatAgent(proposer || entry.actor);
  const human = formatHuman(entry.actor);

  if (entry.type === 'APPROVED_APPLIED') {
    return (
      <Text>
        {`${human} approved `}
        <Text color="color.text.discovery" weight="medium">
          {agent.name}
        </Text>
        {`'s ${proposalChangeNoun(proposal)}`}
      </Text>
    );
  }
  if (entry.type === 'DENIED_OUT_OF_SCOPE' || entry.type === 'BLOCKED_RELEASE_GATE') {
    return (
      <Text>
        <Text color="color.text.discovery" weight="medium">
          {agent.name}
        </Text>
        {` ${blockedReasonText(entry)}`}
      </Text>
    );
  }
  if (entry.type === 'ROLLED_BACK') {
    return (
      <Text>
        {`${human} undid `}
        <Text color="color.text.discovery" weight="medium">
          {agent.name}
        </Text>
        {"'s change"}
      </Text>
    );
  }
  if (entry.type === 'PARTIAL_ROLLBACK_WORKFLOW_LOCKED') {
    return <Text>{`${human} restored fields (status kept by Jira workflow)`}</Text>;
  }
  if (entry.type === 'REJECTED') {
    return <Text>{`${human} rejected a proposed change`}</Text>;
  }
  if (entry.type === 'STAGED') {
    return (
      <Text>
        <Text color="color.text.discovery" weight="medium">
          {agent.name}
        </Text>
        {' proposed a change for approval'}
      </Text>
    );
  }
  if (entry.type === 'ALLOWED') {
    return (
      <Text>
        <Text color="color.text.discovery" weight="medium">
          {agent.name}
        </Text>
        {' ran a policy check'}
      </Text>
    );
  }
  if (entry.type === 'POLICY_UPDATED') {
    return <Text>{`${human} updated ScopeLock rules`}</Text>;
  }
  if (entry.type === 'DEMO_SEEDED') {
    return <Text>{`${human} loaded demo issues`}</Text>;
  }
  return <Text>{String(entry.type || '').replace(/_/g, ' ')}</Text>;
};

const headlineFor = (pendingCount, blockedTodayCount, blockedTotalCount) => {
  if (pendingCount === 1) return '1 AI change is waiting for your approval';
  if (pendingCount > 1) return `${pendingCount} AI changes are waiting for your approval`;
  if (blockedTodayCount > 0) return `Nothing to approve. ${blockedTodayCount} blocked today`;
  if (blockedTotalCount > 0) return `Nothing to approve. ${blockedTotalCount} blocked`;
  return 'All AI changes are reviewed';
};

const Hub = () => {
  const [state, setState] = useState(null);
  const [busy, setBusy] = useState(null);
  const [notice, setNotice] = useState(null);
  const [verdict, setVerdict] = useState(null);
  const [expandedProposalId, setExpandedProposalId] = useState(null);
  const [tabIndex, setTabIndex] = useState(0);
  const [ledgerOpen, setLedgerOpen] = useState(false);
  const [showJson, setShowJson] = useState(false);
  const [projectsDraft, setProjectsDraft] = useState(null);

  const refresh = async () => setState(await invoke('getHubState'));
  useEffect(() => {
    refresh();
  }, []);

  const run = async (tag, name, payload = {}, issueKey = '') => {
    setBusy(tag);
    const result = /** @type {any} */ (await invoke(name, payload));
    if (name === 'verifyChain' && result && result.verdict) setVerdict(result.verdict);
    setNotice(formatNotice(name, result, issueKey));
    await refresh();
    setBusy(null);
  };

  if (!state) return <Spinner label="Loading ScopeLock Hub" />;
  if (state.status === 'ERROR') {
    return (
      <SectionMessage appearance="error" title="ScopeLock could not load">
        <Text>{state.message}</Text>
      </SectionMessage>
    );
  }

  const { policy } = state;
  const savePolicy = (patch) =>
    run('policy', 'savePolicy', {
      policy: {
        ...policy,
        ...patch,
        releaseGate: { ...policy.releaseGate, ...(patch.releaseGate || {}) },
      },
    });

  const proposals = state.proposals || [];
  const recentLedger = state.recentLedger || [];
  const proposalById = new Map(proposals.map((p) => [p.id, p]));
  const pending = proposals.filter((p) => p.status === 'PENDING_APPROVAL');
  const hero = pending[0];
  const heroAgent = hero ? formatAgent(hero.proposer) : null;
  const heroChecks = hero ? summarizeChecks(hero) : null;

  const blockedEntries = recentLedger
    .filter((e) => e.type === 'DENIED_OUT_OF_SCOPE' || e.type === 'BLOCKED_RELEASE_GATE')
    .slice()
    .reverse();
  const todayUtc = new Date().toISOString().slice(0, 10);
  const blockedTodayCount = blockedEntries.filter((e) => String(e.ts || '').startsWith(todayUtc)).length;
  const blockedSummaryLabel =
    blockedTodayCount > 0
      ? `${blockedTodayCount} blocked today`
      : blockedEntries.length > 0
        ? `${blockedEntries.length} blocked`
        : '0 blocked today';
  const showChecks = Boolean(hero && expandedProposalId === hero.id);
  const activityRows = recentLedger.slice().reverse();
  const chain = verdict || state.chain;
  const exportedChain = state.exportedChain || {
    meta: { count: recentLedger.length, headHash: (chain && chain.headHash) || '0'.repeat(64) },
    entries: recentLedger,
  };
  const isEmpty = proposals.length === 0 && recentLedger.length === 0;

  const renderLedgerRows = (entries, emptyText) => {
    if (entries.length === 0) {
      return (
        <Box xcss={tabBody}>
          <Text color="color.text.subtle">{emptyText}</Text>
        </Box>
      );
    }
    return (
      <Stack space="space.0">
        {entries.map((entry) => {
          const proposalId = entry.detail && entry.detail.proposalId;
          const proposal = proposalId ? proposalById.get(proposalId) : null;
          const meta = statusInfo(entry.type);
          const canUndo = entry.type === 'APPROVED_APPLIED' && proposal && proposal.status === 'APPLIED' && proposal.snapshotHash;
          return (
            <Box key={entry.index} xcss={listRow}>
              <Inline spread="space-between" space="space.150" alignBlock="center" shouldWrap rowSpace="space.100">
                <Inline space="space.150" alignBlock="center" shouldWrap>
                  <Text size="small" color="color.text.subtlest">
                    {shortTime(entry.ts)}
                  </Text>
                  {entry.subject && <Code>{entry.subject}</Code>}
                  <ActivitySentence entry={entry} proposal={proposal} />
                </Inline>
                <Inline space="space.150" alignBlock="center">
                  <Text weight="medium" color={meta.color}>
                    {meta.label}
                  </Text>
                  {canUndo && (
                    <LoadingButton
                      appearance="subtle"
                      spacing="compact"
                      isLoading={busy === `rollback-${proposal.id}`}
                      isDisabled={busy !== null}
                      onClick={() => run(`rollback-${proposal.id}`, 'rollbackProposal', { proposalId: proposal.id }, proposal.issueKey)}
                    >
                      Undo
                    </LoadingButton>
                  )}
                </Inline>
              </Inline>
            </Box>
          );
        })}
      </Stack>
    );
  };

  return (
    <Box xcss={pageShell}>
      <Stack space="space.400">
        <Inline spread="space-between" alignBlock="start" shouldWrap rowSpace="space.150">
          <Stack space="space.100">
            <Inline space="space.100" alignBlock="center">
              <Text size="small" color="color.text.subtlest">
                ScopeLock
              </Text>
              {policy.mode === 'READ_ONLY' && <Lozenge appearance="moved">Read-only</Lozenge>}
            </Inline>
            <Heading size="large" as="h1">
              {headlineFor(pending.length, blockedTodayCount, blockedEntries.length)}
            </Heading>
            <Text color="color.text.subtle">
              {`AI agents can read ${formatProjectList(policy.allowedProjects)}. Anything they change waits here until a person approves it.`}
            </Text>
          </Stack>
          {!isEmpty && (
            <LoadingButton
              appearance="subtle"
              isLoading={busy === 'seed'}
              isDisabled={busy !== null}
              onClick={() => run('seed', 'seedDemoRelease')}
            >
              Load demo
            </LoadingButton>
          )}
        </Inline>

        <Inline space="space.200" alignBlock="center" separator="|" shouldWrap>
          <Inline alignBlock="center">
            <Text color="color.text.subtle">{`${pending.length} waiting`}</Text>
          </Inline>
          <Inline alignBlock="center">
            <Text color="color.text.subtle">{blockedSummaryLabel}</Text>
          </Inline>
          <Inline space="space.075" alignBlock="center">
            <Icon
              glyph={chain.valid ? 'check-circle' : 'error'}
              color={chain.valid ? 'color.icon.success' : 'color.icon.danger'}
              size="small"
              label=""
            />
            <Text color={chain.valid ? 'color.text.subtle' : 'color.text.danger'}>
              {chain.valid ? `${chain.length} of ${chain.length} receipts verified` : `Receipt #${chain.tamperedIndex} mismatch`}
            </Text>
          </Inline>
        </Inline>

        {notice &&
          (notice.ok ? (
            <Inline space="space.100" alignBlock="center">
              <Icon glyph="check-circle" color="color.icon.success" size="small" label="" />
              <Text color="color.text.subtle">{notice.text}</Text>
            </Inline>
          ) : (
            <SectionMessage appearance="error" title={notice.title}>
              <Text>{notice.text}</Text>
            </SectionMessage>
          ))}

        {isEmpty ? (
          <EmptyState
            header="No AI changes yet"
            description="Connect an MCP client or load a demo release to see how ScopeLock holds AI writes for approval."
            primaryAction={
              <LoadingButton
                appearance="primary"
                isLoading={busy === 'seed'}
                isDisabled={busy !== null}
                onClick={() => run('seed', 'seedDemoRelease')}
              >
                Load demo
              </LoadingButton>
            }
            secondaryAction={
              <Button appearance="subtle" onClick={() => setTabIndex(3)}>
                Connect MCP
              </Button>
            }
          />
        ) : hero ? (
          <Stack space="space.150">
            <Box xcss={focusCard}>
              <Stack space="space.250">
                <Inline space="space.100" alignBlock="center" shouldWrap>
                  <Lozenge appearance="moved">WAITING</Lozenge>
                  <Text color="color.text.subtle">
                    <Text color="color.text.discovery" weight="medium">
                      {heroAgent.name}
                    </Text>
                    {`${heroAgent.suffix} wants to change`}
                  </Text>
                </Inline>

                <Heading size="medium" as="h2">
                  <Code>{hero.issueKey}</Code>
                  {` ${hero.summary}`}
                </Heading>

                <ChangeRows changes={hero.changes} />

                <Box xcss={cardDivider} />

                <Stack space="space.100">
                  <Inline space="space.100" alignBlock="center" shouldWrap>
                    <Icon
                      glyph={heroChecks.allPassed ? 'check-circle' : 'error'}
                      color={heroChecks.allPassed ? 'color.icon.success' : 'color.icon.danger'}
                      size="small"
                      label=""
                    />
                    <Text color={heroChecks.allPassed ? 'color.text.success' : 'color.text.danger'}>{heroChecks.summary}</Text>
                    <Button
                      appearance="subtle"
                      spacing="compact"
                      onClick={() => setExpandedProposalId(showChecks ? null : hero.id)}
                    >
                      {showChecks ? 'Hide checks' : 'Show checks'}
                    </Button>
                  </Inline>

                  {showChecks && (
                    <Stack space="space.050">
                      {heroChecks.items.map((item) => (
                        <Text key={item.text} size="small" color={item.ok ? 'color.text.subtle' : 'color.text.danger'}>
                          {`${item.ok ? 'Pass' : 'Fail'}: ${item.text}`}
                        </Text>
                      ))}
                    </Stack>
                  )}

                  {hero.untrustedTextMarkers && hero.untrustedTextMarkers.length > 0 && (
                    <Inline space="space.100" alignBlock="center">
                      <Icon glyph="warning" color="color.icon.warning" size="small" label="Warning" />
                      <Text size="small" color="color.text.warning">
                        Instruction-like text found in this issue. Treated as data only.
                      </Text>
                    </Inline>
                  )}
                </Stack>

                <Inline spread="space-between" alignBlock="center" shouldWrap rowSpace="space.150">
                  <Box xcss={responsiveSlot}>
                    <Inline space="space.100" shouldWrap rowSpace="space.100">
                      <Box xcss={responsiveSlot}>
                        <LoadingButton
                          appearance="primary"
                          shouldFitContainer
                          isLoading={busy === `approve-${hero.id}`}
                          isDisabled={busy !== null || !heroChecks.allPassed}
                          onClick={() => run(`approve-${hero.id}`, 'approveProposal', { proposalId: hero.id }, hero.issueKey)}
                        >
                          Approve and apply
                        </LoadingButton>
                      </Box>
                      <Box xcss={responsiveSlot}>
                        <LoadingButton
                          appearance="subtle"
                          shouldFitContainer
                          isLoading={busy === `reject-${hero.id}`}
                          isDisabled={busy !== null}
                          onClick={() => run(`reject-${hero.id}`, 'rejectProposal', { proposalId: hero.id }, hero.issueKey)}
                        >
                          Reject
                        </LoadingButton>
                      </Box>
                    </Inline>
                  </Box>
                  <Text size="small" color="color.text.subtlest">
                    Applied as you. A snapshot is saved first, so you can undo.
                  </Text>
                </Inline>
              </Stack>
            </Box>

            {pending.length > 1 && (
              <Text size="small" color="color.text.subtle">
                {`+${pending.length - 1} more waiting: ${pending
                  .slice(1)
                  .map((p) => p.issueKey)
                  .join(', ')}`}
              </Text>
            )}
          </Stack>
        ) : (
          <Inline space="space.100" alignBlock="center">
            <Icon glyph="check-circle" color="color.icon.success" size="small" label="" />
            <Text color="color.text.subtle">No AI changes waiting for approval.</Text>
          </Inline>
        )}

        <Tabs id="scopelock-tabs" selected={tabIndex} onChange={setTabIndex}>
          <TabList>
            <Tab>Activity</Tab>
            <Tab>{blockedEntries.length > 0 ? `Blocked ${blockedEntries.length}` : 'Blocked'}</Tab>
            <Tab>Rules</Tab>
            <Tab>Connect MCP</Tab>
          </TabList>

          <TabPanel>
            <Stack space="space.200">
              {renderLedgerRows(activityRows, 'No activity recorded yet.')}
              <Inline>
                <Button appearance="subtle" onClick={() => setLedgerOpen(true)}>
                  View full audit ledger
                </Button>
              </Inline>
            </Stack>
          </TabPanel>

          <TabPanel>{renderLedgerRows(blockedEntries, 'No blocked requests yet.')}</TabPanel>

          <TabPanel>
            <Box xcss={tabBody}>
              <Stack space="space.250">
                <Stack space="space.100">
                  <Text weight="medium">Allowed project keys</Text>
                  <Inline space="space.100" alignBlock="center">
                    <Textfield
                      isCompact
                      isMonospaced
                      placeholder="DEMO, REL"
                      value={projectsDraft === null ? policy.allowedProjects.join(', ') : projectsDraft}
                      onChange={(e) => setProjectsDraft(e.target.value)}
                    />
                    <LoadingButton
                      appearance="subtle"
                      isLoading={busy === 'policy'}
                      isDisabled={busy !== null}
                      onClick={() =>
                        savePolicy({
                          allowedProjects: String(projectsDraft === null ? policy.allowedProjects.join(', ') : projectsDraft)
                            .split(/[\s,]+/)
                            .filter(Boolean),
                        })
                      }
                    >
                      Save
                    </LoadingButton>
                  </Inline>
                </Stack>

                <Inline spread="space-between" alignBlock="center">
                  <Text>Block Done on open blockers</Text>
                  <Toggle
                    id="gate-blockers"
                    isChecked={policy.releaseGate.blockOnUnresolvedBlockers}
                    isDisabled={busy !== null}
                    onChange={() =>
                      savePolicy({
                        releaseGate: { blockOnUnresolvedBlockers: !policy.releaseGate.blockOnUnresolvedBlockers },
                      })
                    }
                  />
                </Inline>

                <Inline spread="space-between" alignBlock="center">
                  <Text>Require acceptance criteria</Text>
                  <Toggle
                    id="gate-ac"
                    isChecked={policy.releaseGate.requireAcceptanceCriteria}
                    isDisabled={busy !== null}
                    onChange={() =>
                      savePolicy({
                        releaseGate: { requireAcceptanceCriteria: !policy.releaseGate.requireAcceptanceCriteria },
                      })
                    }
                  />
                </Inline>

                <Inline spread="space-between" alignBlock="center">
                  <Text>Read-only mode</Text>
                  <Toggle
                    id="mode-ro"
                    isChecked={policy.mode === 'READ_ONLY'}
                    isDisabled={busy !== null}
                    onChange={() => savePolicy({ mode: policy.mode === 'READ_ONLY' ? 'STAGED_APPROVAL' : 'READ_ONLY' })}
                  />
                </Inline>
              </Stack>
            </Box>
          </TabPanel>

          <TabPanel>
            <Box xcss={tabBody}>
              <Stack space="space.200">
                <Stack space="space.100">
                  <Text weight="medium">MCP endpoint</Text>
                  <Textfield isReadOnly isMonospaced value={state.mcp.endpoint} aria-labelledby="mcp-endpoint" />
                </Stack>
                <List type="ordered">
                  {state.mcp.enablement.map((step) => (
                    <ListItem key={step}>{step}</ListItem>
                  ))}
                </List>
                <Text size="small" color="color.text.subtlest">
                  Hosted on Atlassian Forge with 0 egress. Policy checks, approvals and audit records stay inside your Jira site.
                </Text>
              </Stack>
            </Box>
          </TabPanel>
        </Tabs>

        <ModalTransition>
          {ledgerOpen && (
            <Modal onClose={() => setLedgerOpen(false)} width="x-large">
              <ModalHeader>
                <ModalTitle>Audit ledger</ModalTitle>
              </ModalHeader>
              <ModalBody>
                <Stack space="space.200">
                  <Text color="color.text.subtle">Every decision is hash-chained. Verify any time.</Text>

                  <Inline spread="space-between" alignBlock="center" shouldWrap rowSpace="space.100">
                    <Inline space="space.100" alignBlock="center">
                      <Icon
                        glyph={chain.valid ? 'check-circle' : 'error'}
                        color={chain.valid ? 'color.icon.success' : 'color.icon.danger'}
                        size="small"
                        label=""
                      />
                      <Text color={chain.valid ? 'color.text.success' : 'color.text.danger'}>
                        {chain.valid
                          ? `${chain.length} of ${chain.length} receipts verified`
                          : `Entry #${chain.tamperedIndex} does not match (${chain.reason})`}
                      </Text>
                    </Inline>
                    <ButtonGroup>
                      <LoadingButton
                        appearance="subtle"
                        isLoading={busy === 'verify'}
                        isDisabled={busy !== null}
                        onClick={() => run('verify', 'verifyChain')}
                      >
                        Verify chain
                      </LoadingButton>
                      <Button appearance="subtle" onClick={() => setShowJson(!showJson)}>
                        {showJson ? 'Hide JSON' : 'JSON export'}
                      </Button>
                    </ButtonGroup>
                  </Inline>

                  {!chain.valid && (
                    <SectionMessage appearance="error" title={`Audit entry #${chain.tamperedIndex} does not match (${chain.reason})`}>
                      <Text>{`Expected ${chain.expectedHash}`}</Text>
                      <Text>{`Found ${chain.actualHash}`}</Text>
                    </SectionMessage>
                  )}

                  {showJson && <CodeBlock language="json" text={JSON.stringify(exportedChain, null, 2)} />}

                  <DynamicTable
                    head={{
                      cells: ['SEQ', 'TIMESTAMP', 'ISSUE', 'ACTOR', 'OUTCOME', 'RECEIPT HASH'].map((c) => ({ key: c, content: c })),
                    }}
                    rows={activityRows.map((e) => ({
                      key: String(e.index),
                      cells: [
                        { key: 'SEQ', content: `#${e.index}` },
                        { key: 'TIMESTAMP', content: utc(e.ts) },
                        { key: 'ISSUE', content: <Code>{e.subject || ''}</Code> },
                        {
                          key: 'ACTOR',
                          content: e.actor && e.actor.kind === 'agent' ? formatAgent(e.actor).name : formatHuman(e.actor),
                        },
                        { key: 'OUTCOME', content: <StatusBadge status={e.type} /> },
                        {
                          key: 'RECEIPT HASH',
                          content: (
                            <Tooltip content={e.entryHash || ''}>
                              <Code>{shortHash(e.entryHash)}</Code>
                            </Tooltip>
                          ),
                        },
                      ],
                    }))}
                  />
                </Stack>
              </ModalBody>
              <ModalFooter>
                <Button appearance="subtle" onClick={() => setLedgerOpen(false)}>
                  Close
                </Button>
              </ModalFooter>
            </Modal>
          )}
        </ModalTransition>
      </Stack>
    </Box>
  );
};

ForgeReconciler.render(
  <React.StrictMode>
    <Hub />
  </React.StrictMode>,
);
