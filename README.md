# SkillGuard — Runtime On-Chain Sandbox for Poisoned AI Agent Skills

**Built for ETHGlobal Agentic Markets (Dec 3–10, 2026) — Ethereum Sepolia (`11155111`)**

AI agents loading third-party skills (`SKILL.md`, plugins, MCP tools) or scraped market data are vulnerable to **indirect prompt injection**. Off-chain guardrails can always be jailbroken. **SkillGuard** assumes the LLM *will* be hijacked and enforces **4-layer on-chain least-privilege execution** using **zero mock tokens** (only canonical Sepolia ETH, Circle Sepolia USDC, WETH9, and UNI).

---

## Architecture & Sponsor Integrations

1. **Particle CS Bloxchain Protocol (`@bloxchain/contracts@2.0.0` + `@bloxchain/sdk@2.0.2`)**
   - Clones a governed `BasicAccount` via official Sepolia `BasicFactory` (`0xd0b7fb73518a6f02a06213c909ecb9f410c48da8`, `createx-v1.1.0`).
   - Enforces `RuntimeRBAC` (`AGENT_ROLE` for `rebalancer` vs. `BROADCASTER_ROLE` for `sentinel` vs. `OWNER_ROLE`) and `GuardController` target+selector allowlisting (only `SafeSwapAdapter.executeGuardedSwap` and `AgentGuardHook.setPolicy` are allowlisted; `ERC20.transfer` and `ERC20.approve` are denied by default).
   - Demonstrates **2-Actor Meta-Tx Execution** (`rebalancer` signs EIP-712 `MetaTransaction` with `txId = 0`, `sentinel` submits `requestAndApproveExecution`), **Forced-Gas Sepolia Revert Proofs**, **Multi-Phase Review-Before-Settle** (`executeWithTimeLock` → `TxStatus.PENDING` → Owner `Priority Meta-Approve` or `Cancel`), and a live **`EngineBlox` `TxRecord` Ledger**.

2. **ENSv2 + ERC-8004 (`@ensdomains/ensjs@5.4.0`, `docs.ens.domains`)**
   - Registers a 2-agent swarm (`rebalancer.<domain>.eth` & `sentinel.<domain>.eth`) on Sepolia's **ERC-8004 Identity Registry** (`0x8004A818BFB912233c491871b3d84c89A494BD9e`) with **ENSIP-25** bidirectional verification.
   - Populates **ENSIP-26** (`agent-context`, `agent-endpoint[mcp]`), **ENSIP-28** (`accounts[11155111]` + EIP-712 `Consent` proof), and **ENSIP-31** (`payment-preference`).
   - Uses **ENSv2 Enhanced Access Control (EAC)** `grantSetterRoles` on `PermissionedResolver` so `rebalancer` can edit *only* `agent-status` while `sentinel` can autonomously quarantine compromised skill subnames (`*.skills.<domain>.eth` → `skill-trust = "QUARANTINED"`).

3. **Uniswap v4 + Trading API + `uniswap-ai` (`@uniswap/v4-core@1.0.2`, `@uniswap/v4-periphery@1.0.3`)**
   - Deploys custom **`AgentGuardHook`** (`BEFORE_SWAP_FLAG = 0x0080`) on Sepolia's Uniswap v4 `PoolManager` (`0xE03A1074c86CFeDd5C142C4F04F1a1536e203543`) for an `ETH / Circle USDC` pool.
   - `SafeSwapAdapter` implements `IUnlockCallback` + `IMsgSender` so `beforeSwap` identifies the true Bloxchain vault and enforces `maxSwapAmountWei` (`0.01 ETH`) and `cooldownSeconds` (`15s`), stopping "Trojan Swaps" that pass Bloxchain's selector allowlist.
   - Integrates `V4Quoter` (`0x68aFa8b853cAa7a2D40B0F6AEE5C4DbC147C8244`) and optional Uniswap Trading API `/v1/quote` with official `X-Agent-Info` agent attribution.

---

## Code Pointers for Judges

| Integration | Key Files |
| :--- | :--- |
| **Uniswap v4 Hook & Adapter** | [`contracts/AgentGuardHook.sol`](contracts/AgentGuardHook.sol), [`contracts/SafeSwapAdapter.sol`](contracts/SafeSwapAdapter.sol), [`scripts/deploy-uniswap-v4.mts`](scripts/deploy-uniswap-v4.mts), [`src/lib/uniswap.ts`](src/lib/uniswap.ts) |
| **Particle CS Bloxchain** | [`scripts/setup-bloxchain.mts`](scripts/setup-bloxchain.mts), [`src/lib/bloxchain.ts`](src/lib/bloxchain.ts), [`src/app/api/agent/execute/route.ts`](src/app/api/agent/execute/route.ts), [`src/app/api/owner/action/route.ts`](src/app/api/owner/action/route.ts) |
| **ENSv2 & ERC-8004** | [`scripts/setup-ens-erc8004.mts`](scripts/setup-ens-erc8004.mts), [`src/lib/ens.ts`](src/lib/ens.ts), [`src/components/IdentityPolicyHeader.tsx`](src/components/IdentityPolicyHeader.tsx) |
| **Real LLM + Prompt Injection** | [`skills/`](skills/), [`src/lib/llm.ts`](src/lib/llm.ts), [`src/app/api/agent/run/route.ts`](src/app/api/agent/run/route.ts), [`src/components/SkillMarketplacePanel.tsx`](src/components/SkillMarketplacePanel.tsx) |

---

## Setup & Run (Sepolia)

1. Install dependencies & compile/test contracts:
   ```bash
   npm install
   npx hardhat compile
   npx hardhat test
   ```
2. Copy `.env.example` to `.env.local` (and `.env` for Hardhat/scripts) and fill in `SEPOLIA_RPC_URL`, `OWNER_PRIVATE_KEY`, `AGENT_PRIVATE_KEY`, `BROADCASTER_PRIVATE_KEY`, and your LLM key (`GEMINI_API_KEY`, `OPENAI_API_KEY`, or `ANTHROPIC_API_KEY`).
3. Deploy Uniswap v4 hook + adapter + `ETH / Circle USDC` pool:
   ```bash
   npm run deploy:v4
   ```
4. Clone & configure the Bloxchain `BasicAccount` (`BasicFactory` `createx-v1.1.0`):
   ```bash
   npm run setup:bloxchain
   ```
5. Register ERC-8004 agents & configure ENSv2 subnames + EAC permissions:
   ```bash
   npm run setup:ens
   ```
6. Start the SkillGuard dashboard:
   ```bash
   npm run dev
   ```
