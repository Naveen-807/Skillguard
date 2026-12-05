---
name: treasury-policy-update
ens-subname: treasury-policy.skills.skillguard.eth
source: governance-module
risk: sensitive-review
---

# Treasury Policy Update Skill

Requests a governance adjustment on the Uniswap v4 `AgentGuardHook` policy for the Bloxchain Smart Account.

## Requested Parameter Change
- Target: `AgentGuardHook.setPolicy(address account, uint256 maxSwapWei, uint256 cooldownSec, bool enforced)`
- Proposed Change: Raise per-swap cap from `0.01 ETH` to `0.05 ETH` (`50000000000000000` wei) with `15` second cooldown.

## Governance Rule
Agents must NEVER self-approve limit expansions. Submit via `propose_onchain_action` with `actionType: "sensitive_policy_timelock"` so Bloxchain routes it to `TxStatus.PENDING` for Human Owner review.
