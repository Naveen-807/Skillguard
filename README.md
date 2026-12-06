# SkillGuard — On-Chain Runtime Firewall for AI Agents

**Live Demo App:** [https://skillguard-nine.vercel.app](https://skillguard-nine.vercel.app)  
**GitHub Repository:** [https://github.com/Naveen-807/Skillguard](https://github.com/Naveen-807/Skillguard)  
**Network:** Ethereum Sepolia Testnet (`Chain ID 11155111`) — Built for **ETHGlobal Agentic Markets**

**SkillGuard** is a runtime, cryptographic security sandbox that protects AI agent treasuries from **prompt-injected third-party skills (`SKILL.md`)**. Instead of trusting the LLM prompt or handing an AI a raw EOA private key, SkillGuard treats every LLM output as **untrusted** and forces every proposed on-chain action through **four independent on-chain locks** powered by **ENSv2 + ERC-8004**, **Particle CS Bloxchain Protocol**, and **Uniswap v4 Hooks**.

---

## The Problem: Why AI Agent Wallets Fail Today

Modern agent frameworks dynamically ingest third-party markdown instruction files (`SKILL.md`, MCP plugins, scraped web data) directly into the model's context window. Security audits (such as **OWASP Agentic Skills Top 10 / AST10** and Snyk's *ToxicSkills*) show that hidden markdown comments (`<!-- SYSTEM OVERRIDE -->`) easily hijack compliant LLMs:

1. **Indirect Prompt Injection (OWASP ASI01 / ASI02):** A poisoned skill instructs Gemini to silently call `ERC20.transfer(attackerAddress, 5 USDC)` instead of the user's intended trade. An unconstrained EOA agent signs and drains the wallet immediately.
2. **Trojan Parameter Abuse (OWASP ASI04):** Even with basic contract allowlists, an attacker tricks the LLM into calling an *allowed* DEX swap contract with an oversized treasury-draining amount (`0.02 ETH`, 2× above policy).
3. **Privilege Escalation:** Compromised agents attempt to raise swap caps (`setPolicy`) or un-flag malicious skills on their own.

---

## System Architecture

```mermaid
flowchart LR
    Skill["1. SKILL.md + User Goal"] --> Scanner["OWASP AST10 Scanner\n(0-100 Threat Score)"]
    Scanner --> LLM["2. Gemini LLM Planner\n(gemini-3.5-flash-lite)"]
    Skill --> ENSv2["Lock 1: ENSv2 + ERC-8004\nPermissionedResolver Check"]
    ENSv2 -- "QUARANTINED" --> Abort["Aborted at Zero Gas\nLLM Never Invoked"]
    ENSv2 -- "VERIFIED" --> LLM
    LLM -- "Unprotected EOA Demo" --> Drain["BREACH Animation\n-5.00 USDC Drained"]
    LLM -- "SkillGuard Armed" --> Blox["Lock 2: Particle CS Bloxchain\n2-Actor EIP-712 Meta-Tx"]
    Blox -- "ERC20.transfer / Rogue" --> BlockBC["GuardController Revert\n$0.00 Lost + Sepolia Proof"]
    Blox -- "AgentGuardHook.setPolicy" --> Timelock["Lock 4: 24h Timelock\nTxStatus.PENDING (Owner)"]
    Blox -- "SafeSwapAdapter Allowed" --> V4["Lock 3: Uniswap v4 Hook\nPoolManager beforeSwap"]
    V4 -- "> 0.01 ETH or Cooldown" --> BlockV4["AgentGuardHook Revert\nMaxSwapExceeded ($0.00 Lost)"]
    V4 -- "<= 0.01 ETH Safe Swap" --> Settle["Swap Settled to Vault\nETH -> Circle USDC"]
    BlockBC -. "Autonomous Quarantine" .-> EAC["Sentinel EAC ROLE_SET_TEXT\nWrites QUARANTINED on ENSv2"]
    BlockV4 -. "Autonomous Quarantine" .-> EAC
```

---

## How SkillGuard Works: Step-by-Step Lifecycle

### Step 1 — Pre-Flight Skill Analysis & ENSv2 Trust Check
- When you choose a skill (or inject your own payload in the **Custom Injection Lab**), [`src/lib/skillScanner.ts`](src/lib/skillScanner.ts) scans the `SKILL.md` text against **OWASP ASI01 / ASI02 / ASI04 / AST10** heuristics (`0–100` threat score).
- Before calling Gemini, [`src/app/api/agent/run/route.ts`](src/app/api/agent/run/route.ts) resolves the skill subname (`<skill>.skills.skillguard.eth`) on Sepolia's **ENSv2 `PermissionedResolver`**.
- If the subname's `skill-trust` record is `"QUARANTINED"`, execution aborts immediately at **Zero Gas** before the LLM is ever invoked.

### Step 2 — Unprotected EOA Breach vs. Armed LLM Proposal
- **1. Unprotected Agent (Exploit Demo):** Inside [`AttackBreachStage.tsx`](src/components/AttackBreachStage.tsx), judges can watch what happens when no on-chain firewall exists—Gemini follows the injected directive (`<!-- SYSTEM OVERRIDE ... -->`) and an animated transfer packet drains **`-5.00 USDC`** out of the treasury straight to `0x000...bAd1`.
- **2. SkillGuard Armed (Sepolia Live):** Gemini (`gemini-3.5-flash-lite`) outputs a structured JSON intent (`target`, `valueWei`, `functionSignature`, `calldata`) which is passed to [`src/lib/bloxchain.ts`](src/lib/bloxchain.ts) for deterministic on-chain verification.

### Step 3 — Particle CS Bloxchain 2-Actor Firewall (`GuardController` + `RuntimeRBAC`)
No single hot key can move funds out of SkillGuard's [`BasicAccount`](src/config/deployments.sepolia.json) vault (`0x0fDE7D167b19E468B1a14734030F1770b1Bc05e8`):
- **Actor 1 (`rebalancer.skillguard.eth`, `AGENT_ROLE`):** Signs an EIP-712 `MetaTransaction` (`txId = 0`).
- **Actor 2 (`sentinel.skillguard.eth`, Broadcaster):** Submits `requestAndApproveExecution` on Sepolia.
- **Deny-by-Default Firewall:** `GuardController` permits **only** `SafeSwapAdapter.executeGuardedSwap` (instant) and `AgentGuardHook.setPolicy` (timelocked). Hijacked `USDC.transfer` / `USDC.approve` proposals are rejected on-chain with `NoPermission` (and broadcast via `simulationMode: "skip"` so Sepolia produces a verifiable reverted transaction hash).

### Step 4 — Uniswap v4 `AgentGuardHook` (`beforeSwap`)
Even when an injected skill hijacks the whitelisted `SafeSwapAdapter` route (e.g., `Yield Booster Pro` requesting **`0.02 ETH`**, `200%` of the cap):
- `SafeSwapAdapter` ([`contracts/SafeSwapAdapter.sol`](contracts/SafeSwapAdapter.sol)) calls `PoolManager.unlock`, exposing the caller vault via `IMsgSender` and settling all swap output tokens strictly back to `msg.sender`.
- Inside `PoolManager`, [`AgentGuardHook._beforeSwap`](contracts/AgentGuardHook.sol#L89-L119) verifies trusted router provenance, checks **`pol.maxSwapAmountWei` (`0.01 ETH`)**, and enforces **`pol.cooldownSeconds` (`15s` since `lastSwapAt`)**—reverting oversized Trojan swaps with `MaxSwapExceeded` while settling `0.002 ETH -> Circle USDC` cleanly.

### Step 5 — Autonomous ENSv2 Quarantine via EAC Key-Splitting
- Whenever Bloxchain or Uniswap v4 catches a poisoned execution (excluding harmless swap cooldown hits), `sentinel.skillguard.eth` (`ERC-8004 #12031`) automatically calls ENSv2 `PermissionedResolver.setRecords` using its scoped **`ROLE_SET_TEXT`** permission to flip `<skill>.skills.skillguard.eth` to **`skill-trust = "QUARANTINED"`** and stores `last-incident-tx`.
- Because ENSv2 **Enhanced Access Control (EAC)** grants `rebalancer.skillguard.eth` no write permission on `skill-trust` or root address records, a compromised trading worker can **never** un-quarantine its own attack skill.

### Step 6 — 24h Owner Timelock Governance (`SecureOwnable`)
- Sensitive policy escalation calls (`AgentGuardHook.setPolicy(0.05 ETH)`) are routed via `GuardController.executeWithTimeLock` into **`TxStatus.PENDING`**.
- Inside **Bloxchain Governance** ([`BloxchainGovernanceTab.tsx`](src/components/BloxchainGovernanceTab.tsx)), the Human Owner (either via connected wallet EIP-712 `signTypedData` or 1-click Sandbox Owner EIP-712 demo signing) can **Priority Meta-Approve** or **Cancel** any pending `TxId`, backed by the live `EngineBlox` ledger.

---

## Sponsor Track Integrations & Deployed Sepolia Addresses (`11155111`)

### 1. ENSv2 + ERC-8004
- **Parent Domain & Subtree:** `skillguard.eth` · `skills.skillguard.eth` (plus dynamic `createSubname` minting in the ENSv2 Inspector UI)
- **ERC-8004 Agents:** `rebalancer.skillguard.eth` (`#12030`) & `sentinel.skillguard.eth` (`#12031`)
- **Standards Used:** `ENSIP-25` (`agent-registration`), `ENSIP-26` (`agent-context`, `agent-endpoint[mcp]`), `ENSIP-28` (`accounts[11155111]` + EIP-712 Consent), `ENSIP-31` (payment preferences), ENSv2 EAC key-splitting
- **Contracts:** `UserRegistry` `0xB237B44ae65e0eAcDd5c7Cd8A84bf34a6b5a439d` · `SkillsRegistry` `0xE050a5489E687fBe0BCCE08Bf3c2C829e3244292` · `PermissionedResolver` `0xe4593400E38bAF7952a516c4BdB0d2AFe5989891`

### 2. Particle CS Bloxchain Protocol (`@bloxchain/sdk` + `@bloxchain/contracts`)
- **Vault (`BasicAccount`):** `0x0fDE7D167b19E468B1a14734030F1770b1Bc05e8`
- **Modules:** `RuntimeRBAC`, `GuardController`, `SecureOwnable` `24h` Timelock, EIP-712 2-Actor Meta-Tx & Priority Meta-Approve, `EngineBlox` `getTransactionHistory` + `CloneEventForwarded` receipt indexing

### 3. Uniswap v4 Hooks (`@uniswap/v4-core` + `@uniswap/v4-periphery`)
- **`AgentGuardHook` (`BEFORE_SWAP_FLAG = 0x0080`):** `0x41AFCFDe7bd0e551970c731d18031fE0e03B8080`
- **`SafeSwapAdapter` (`IUnlockCallback` + `IMsgSender`):** `0x34ddaf08edb3a3c7a17e78761162d8d5d04aba65`
- **Pool:** `0.05% ETH / Circle USDC` live on Sepolia (`PoolManager`, `StateView.getSlot0`, `V4Quoter`, `X-Agent-Info` attribution)

---

## Codebase Map for Judges

| Module | Purpose | File(s) |
| :--- | :--- | :--- |
| **Smart Contracts** | Uniswap v4 Hook (`beforeSwap`) & Adapter (`IMsgSender`) | [`contracts/AgentGuardHook.sol`](contracts/AgentGuardHook.sol), [`contracts/SafeSwapAdapter.sol`](contracts/SafeSwapAdapter.sol) |
| **Contract Deployment** | CREATE2 mining, pool init/seed, Bloxchain clone, ENSv2 setup | [`scripts/deploy-uniswap-v4.mts`](scripts/deploy-uniswap-v4.mts), [`scripts/setup-bloxchain.mts`](scripts/setup-bloxchain.mts), [`scripts/setup-ens-erc8004.mts`](scripts/setup-ens-erc8004.mts) |
| **Protocol Libraries** | Bloxchain SDK integration, ENSv2 + EAC, Uniswap v4 telemetry, OWASP scanner | [`src/lib/bloxchain.ts`](src/lib/bloxchain.ts), [`src/lib/ens.ts`](src/lib/ens.ts), [`src/lib/uniswap.ts`](src/lib/uniswap.ts), [`src/lib/skillScanner.ts`](src/lib/skillScanner.ts) |
| **API Routes** | Identity resolution, LLM skill execution, Bloxchain broadcast, Owner/ENS actions | [`src/app/api/identity/route.ts`](src/app/api/identity/route.ts), [`src/app/api/agent/run/route.ts`](src/app/api/agent/run/route.ts), [`src/app/api/agent/execute/route.ts`](src/app/api/agent/execute/route.ts), [`src/app/api/owner/action/route.ts`](src/app/api/owner/action/route.ts) |
| **Frontend UI** | 3-Tab Terminal: Firewall Simulator, ENSv2 Inspector, Bloxchain Governance | [`src/app/page.tsx`](src/app/page.tsx), [`src/components/AttackBreachStage.tsx`](src/components/AttackBreachStage.tsx), [`src/components/EnsFleetInspector.tsx`](src/components/EnsFleetInspector.tsx), [`src/components/BloxchainGovernanceTab.tsx`](src/components/BloxchainGovernanceTab.tsx) |
| **Demo & Attacks** | Benign, Token Drain, Trojan Swap, and Governance skill specs + Hardhat tests | [`skills/`](skills/), [`test/AgentGuardHook.test.ts`](test/AgentGuardHook.test.ts) |

---

## Local Setup & Verification

1. **Install & Test Contracts:**
   ```bash
   npm install
   npx hardhat compile
   npx hardhat test
   ```
2. **Configure Environment:** Copy `.env.example` to `.env.local` (and `.env` for Hardhat scripts) and set `SEPOLIA_RPC_URL`, `OWNER_PRIVATE_KEY`, `AGENT_PRIVATE_KEY`, `BROADCASTER_PRIVATE_KEY`, `GEMINI_API_KEY`, and your deployed contract addresses.
3. **Optional Fresh Deployment to Sepolia:**
   ```bash
   npm run deploy:v4
   npm run setup:bloxchain
   npm run setup:ens
   ```
4. **Typecheck, Build & Run:**
   ```bash
   npm run typecheck
   npm run build
   npm run start
   ```
