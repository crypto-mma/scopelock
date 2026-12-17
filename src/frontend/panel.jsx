import React, { useEffect, useState } from 'react';
import ForgeReconciler, {
  ButtonGroup,
  Heading,
  Icon,
  Inline,
  LoadingButton,
  Lozenge,
  SectionMessage,
  Spinner,
  Stack,
  Text,
} from '@forge/react';
import { invoke, view } from '@forge/bridge';
import { ChangeRows, formatAgent, formatNotice, proposalActionPhrase, summarizeChecks } from './shared';

// ScopeLock Guard (jira:issuePanel): pending proposal with shared ChangeRows,
// 1-line check summary, approve/reject actions, release status, and undo.

const Panel = () => {
  const [state, setState] = useState(null);
  const [busy, setBusy] = useState(null);
  const [notice, setNotice] = useState(null);

  const refresh = async () => setState(await invoke('getIssueGuardState'));
  useEffect(() => {
    refresh();
  }, []);

  const run = async (tag, name, payload, issueKey = '') => {
    setBusy(tag);
    try {
      const result = /** @type {any} */ (await invoke(name, payload));
      setNotice(formatNotice(name, result, issueKey));
      await refresh();
      const shouldRefreshIssueView =
        (name === 'approveProposal' && result && result.status === 'APPLIED') ||
        (name === 'rollbackProposal' && result && (result.status === 'ROLLED_BACK' || result.status === 'PARTIALLY_ROLLED_BACK'));
      if (shouldRefreshIssueView && view && typeof view.refresh === 'function') {
        try {
          await view.refresh();
        } catch {
          // Host view refresh is unavailable in some contexts (such as offline tests).
        }
      }
    } finally {
      setBusy(null);
    }
  };

  if (!state) return <Spinner label="Loading ScopeLock Guard" />;
  if (state.status !== 'OK') return <Text>{state.detail || state.message || `ScopeLock: ${state.status}`}</Text>;

  const proposals = state.proposals || [];
  const pending = proposals.filter((p) => p.status === 'PENDING_APPROVAL');
  const current = pending[0];
  const applied = proposals.filter((p) => p.status === 'APPLIED' && p.snapshotHash).slice(-1)[0];
  const receipt = (state.receipts || []).slice(-1)[0];
  const { readiness, chain } = state;

  const agent = current ? formatAgent(current.proposer) : null;
  const checks = current ? summarizeChecks(current) : null;
  const receiptCaption = receipt
    ? `Applied as you. Snapshot saved first. Receipt #${receipt.index} ${chain && chain.valid ? 'verified' : 'needs review'}.`
    : 'Applied as you. Snapshot saved first.';

  return (
    <Stack space="space.250">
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

      {current ? (
        <Stack space="space.250">
          <Inline spread="space-between" alignBlock="center" shouldWrap rowSpace="space.100">
            <Heading size="small" as="h3">
              <Text color="color.text.discovery">{agent.name}</Text>
              {`${agent.suffix} ${proposalActionPhrase(current)}`}
            </Heading>
            <Lozenge appearance="moved">WAITING</Lozenge>
          </Inline>

          <ChangeRows changes={current.changes} />

          <Stack space="space.100">
            <Inline space="space.100" alignBlock="center">
              <Icon
                glyph={checks.allPassed ? 'check-circle' : 'error'}
                color={checks.allPassed ? 'color.icon.success' : 'color.icon.danger'}
                size="small"
                label=""
              />
              <Text color={checks.allPassed ? 'color.text.success' : 'color.text.danger'}>{checks.panelSummary}</Text>
            </Inline>

            {current.untrustedTextMarkers && current.untrustedTextMarkers.length > 0 && (
              <Inline space="space.100" alignBlock="center">
                <Icon glyph="warning" color="color.icon.warning" size="small" label="Warning" />
                <Text size="small" color="color.text.warning">
                  Instruction-like text found in this issue. Treated as data only.
                </Text>
              </Inline>
            )}
          </Stack>

          <ButtonGroup>
            <LoadingButton
              appearance="primary"
              isLoading={busy === 'approve'}
              isDisabled={busy !== null || !checks.allPassed}
              onClick={() => run('approve', 'approveProposal', { proposalId: current.id }, current.issueKey)}
            >
              Approve and apply
            </LoadingButton>
            <LoadingButton
              appearance="subtle"
              isLoading={busy === 'reject'}
              isDisabled={busy !== null}
              onClick={() => run('reject', 'rejectProposal', { proposalId: current.id }, current.issueKey)}
            >
              Reject
            </LoadingButton>
          </ButtonGroup>

          <Text size="small" color="color.text.subtlest">
            {receiptCaption}
          </Text>
        </Stack>
      ) : readiness && readiness.ready ? (
        <Inline space="space.100" alignBlock="center">
          <Icon glyph="check-circle" color="color.icon.success" size="small" label="" />
          <Text color="color.text.subtle">No AI changes waiting. Release checks pass.</Text>
        </Inline>
      ) : (
        <SectionMessage appearance="error" title="Can't move to Done yet">
          <Text>{((readiness && readiness.blockers) || []).map((b) => b.detail).join(' ')}</Text>
        </SectionMessage>
      )}

      {applied && (
        <Inline>
          <LoadingButton
            appearance="subtle"
            spacing="compact"
            isLoading={busy === 'rollback'}
            isDisabled={busy !== null}
            onClick={() => run('rollback', 'rollbackProposal', { proposalId: applied.id }, applied.issueKey)}
          >
            Undo last change
          </LoadingButton>
        </Inline>
      )}
    </Stack>
  );
};

ForgeReconciler.render(
  <React.StrictMode>
    <Panel />
  </React.StrictMode>,
);
