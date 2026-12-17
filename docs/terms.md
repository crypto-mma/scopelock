# ScopeLock Terms of Service

Last updated: 2026-12-18

## License

ScopeLock is open-source software licensed under the MIT License. See [`LICENSE`](../LICENSE) for the complete license text.

## Scope of use

ScopeLock is provided for evaluation and operational governance of AI agent write proposals in Atlassian Jira Cloud. By installing or using ScopeLock, you agree to the following operational terms:

1. **Human responsibility for approvals:** ScopeLock stages AI agent write proposals and enforces deterministic scope and release-gate checks, but final approval, rejection, and rollback decisions are executed by signed-in Jira users (`asUser()`). Your team remains responsible for configuring allowlists (`Rules` tab) and reviewing staged diffs before pressing **Approve and apply**.
2. **Jira workflow constraints:** Rollback restores pre-apply field snapshots byte-exactly and attempts to restore the prior status through Jira's available workflow transitions. If a Jira workflow disallows transitioning back from a status, ScopeLock restores the fields and records `PARTIAL_ROLLBACK_WORKFLOW_LOCKED`; resolving the status remains under your Jira project administrator's workflow rules.
3. **Zero external service dependency:** ScopeLock executes inside Atlassian Forge with zero external egress and no external SLA-backed backend operated by the authors.
4. **No warranty:** Consistent with the MIT License, ScopeLock is provided "AS IS", without warranty of any kind, express or implied, including but not limited to the warranties of merchantability, fitness for a particular purpose, and noninfringement. In no event shall the authors or copyright holders be liable for any claim, damages, or other liability arising from use of the software.

## Support

Bug reports, feature requests, and security questions are tracked at `https://github.com/crypto-mma/scopelock/issues`.
