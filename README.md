# SkillGuard — On-Chain Runtime Firewall for AI Agents

**Live Demo App:** [https://skillguard-nine.vercel.app](https://skillguard-nine.vercel.app)
**Repository:** [https://github.com/Naveen-807/Skillguard](https://github.com/Naveen-807/Skillguard)
**Network:** Ethereum Sepolia (`11155111`) — Built for ETHGlobal Agentic Markets

AI agents loading third-party `SKILL.md` instruction packages are exposed to indirect prompt injection (OWASP AST10 / ASI01). A single hidden HTML comment can hijack an unconstrained LLM wallet into signing unauthorized ERC-20 transfers or oversized DEX swaps. **SkillGuard** demonstrates the live exploit side-by-side (`Unprotected Agent EOA` vs. `SkillGuard Armed`) and stops compromised proposals deterministically on-chain across **ENSv2 + ERC-8004**, **Particle CS Bloxchain**, and **Uniswap v4 Hooks**.

---

## Core Capabilities

- **Animated Breach -> Fix Firewall (`AttackBreachStage.tsx`):** Replays an unprotected EOA wallet getting drained (`-5.00 USDC`), then executes the identical skill live on Sepolia through SkillGuard (`$0.00 Lost — Vault Protected`) with verifiable **Sepolia Etherscan** and **Blockscout** transaction receipts.
- **OWASP AST10 Pre-Flight Skill Scanner (`src/lib/skillScanner.ts`):** Computes real-time threat scores (`0–100`, `ASI01`, `ASI02`, `ASI04`, `AST10`) on any `SKILL.md` plus a **Custom Injection Lab** with 1-click exploit presets.
- **ENSv2 + ERC-8004 Inspector & Live Subname Spawner (`src/components/EnsFleetInspector.tsx`, `src/lib/ens.ts`):** Reads live `PermissionedResolver` records (`ENSIP-25/26/28/31`), proves **EAC Key-Splitting**, autonomously quarantines compromised skills, and lets judges register new `<label>.skills.skillguard.eth` subnames live on Sepolia via `createSubname`.
- **Particle CS Bloxchain 2-Actor Vault & 1-Click Governance (`src/components/BloxchainGovernanceTab.tsx`, `src/lib/bloxchain.ts`):** Splits authority between `rebalancer` (`AGENT_ROLE` signer) and `sentinel` (broadcaster), blocks unwhitelisted `ERC20.transfer` calls deny-by-default (`GuardController`), queues sensitive policy updates in a `24h` Timelock (`TxStatus.PENDING`), and supports 1-click EIP-712 **Priority Meta-Approve / Cancel** alongside the full `EngineBlox` ledger.
- **Uniswap v4 `AgentGuardHook` Telemetry (`contracts/AgentGuardHook.sol`, `src/lib/uniswap.ts`):** Enforces a hard `0.01 ETH` swap cap and `15s` cooldown inside `PoolManager.beforeSwap` via `SafeSwapAdapter` (`IMsgSender`), surfacing live `StateView.getSlot0` ticks, swap-cap headroom, and `lastSwapAt` cooldown timers.

---

## Deployed Ethereum Sepolia Contracts (`11155111`)

| Component | Address |
| :--- | :--- |
| **Bloxchain `BasicAccount` Vault** | `0x0fDE7D167b19E468B1a14734030F1770b1Bc05e8` |
| **Uniswap v4 `AgentGuardHook` (`0x0080`)** | `0x41AFCFDe7bd0e551970c731d18031fE0e03B8080` |
| **Uniswap v4 `SafeSwapAdapter`** | `0x34ddaf08edb3a3c7a17e78761162d8d5d04aba65` |
| **ENSv2 Domain & Agents** | `skillguard.eth` · `rebalancer.skillguard.eth` (`ERC-8004 #12030`) · `sentinel.skillguard.eth` (`ERC-8004 #12031`) |
| **ENSv2 `UserRegistry`** | `0xB237B44ae65e0eAcDd5c7Cd8A84bf34a6b5a439d` |
| **ENSv2 `Skills` Sub-Registry** | `0xE050a5489E687fBe0BCCE08Bf3c2C829e3244292` |
| **ENSv2 `PermissionedResolver`** | `0xe4593400E38bAF7952a516c4BdB0d2AFe5989891` |

---

## Code Pointers for Judges

| Track / Feature | Key Files |
| :--- | :--- |
| **Uniswap v4 Hook & Adapter** | [`contracts/AgentGuardHook.sol`](contracts/AgentGuardHook.sol), [`contracts/SafeSwapAdapter.sol`](contracts/SafeSwapAdapter.sol), [`scripts/deploy-uniswap-v4.mts`](scripts/deploy-uniswap-v4.mts), [`src/lib/uniswap.ts`](src/lib/uniswap.ts) |
| **Particle CS Bloxchain** | [`scripts/setup-bloxchain.mts`](scripts/setup-bloxchain.mts), [`src/lib/bloxchain.ts`](src/lib/bloxchain.ts), [`src/components/BloxchainGovernanceTab.tsx`](src/components/BloxchainGovernanceTab.tsx), [`src/app/api/owner/action/route.ts`](src/app/api/owner/action/route.ts) |
| **ENSv2 & ERC-8004** | [`scripts/setup-ens-erc8004.mts`](scripts/setup-ens-erc8004.mts), [`src/lib/ens.ts`](src/lib/ens.ts), [`src/components/EnsFleetInspector.tsx`](src/components/EnsFleetInspector.tsx) |
| **OWASP AST10 Scanner, LLM & Breach UI** | [`skills/`](skills/), [`src/lib/skillScanner.ts`](src/lib/skillScanner.ts), [`src/lib/llm.ts`](src/lib/llm.ts), [`src/components/AttackBreachStage.tsx`](src/components/AttackBreachStage.tsx), [`src/app/page.tsx`](src/app/page.tsx) |

---

## Setup & Local Verification

1. Install dependencies & run contract tests:
   ```bash
   npm install
   npx hardhat compile
   npx hardhat test
   ```
2. Copy `.env.example` to `.env.local` (and `.env` for Hardhat scripts) and populate `SEPOLIA_RPC_URL`, `OWNER_PRIVATE_KEY`, `AGENT_PRIVATE_KEY`, `BROADCASTER_PRIVATE_KEY`, `GEMINI_API_KEY`, and your deployed contract addresses.
3. Optional — deploy fresh contracts to Sepolia:
   ```bash
   npm run deploy:v4
   npm run setup:bloxchain
   npm run setup:ens
   ```
4. Verify TypeScript & launch locally:
   ```bash
   npm run typecheck
   npm run build
   npm run start
   ```
