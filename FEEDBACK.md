# Developer Feedback — ETHGlobal Agentic Markets

Root-level developer experience feedback for **Particle CS (Bloxchain Protocol)** and **Uniswap Foundation**.

---

## Particle CS (Bloxchain Protocol) Feedback

### Packages Used
- `@bloxchain/contracts@2.0.0` (official `createx-v1.1.0` Sepolia catalog: `BasicFactory` `0xd0b7fb73518a6f02a06213c909ecb9f410c48da8`)
- `@bloxchain/sdk@2.0.2` (`BasicFactory`, `GuardController`, `RuntimeRBAC`, `SecureOwnable`, `MetaTransactionSigner`, `readInnerOutcomes`, `explainError`, `basicFactorySendGasLimit`)

### What Worked Well
1. **Official `official-deployed-addresses.json` + Gas Helpers:** Having `resolveOfficialNetwork`, `getOfficialBasicMint`, and `basicFactorySendGasLimit` handle Sepolia's ~76.7M clone gas regime prevented silent EIP-7825 gas-limit failures.
2. **`simulationMode: 'skip'` & `readInnerOutcomes`:** Being able to force-broadcast rejected transactions for verifiable on-chain revert proof while also catching `TxStatus.FAILED` inner outcomes (`InnerTxOutcome`) made debugging and building an audit UI significantly cleaner.
3. **2-Actor Meta-Tx Separation (`SIGN_META_REQUEST_AND_APPROVE` vs `EXECUTE_META_REQUEST_AND_APPROVE`) + Priority `approveTimeLockExecutionWithMetaTx`:** Allowing `BasicAccount` (1-day timelock floor) to still support instant human Owner meta-approvals on `PENDING` requests is ideal for autonomous agent security workflows.

### Friction Points & Feature Requests
1. **ERC-1271 (`isValidSignature`) on `BasicAccount`:** Standards such as **ENSIP-28** verify smart-account consent proofs via ERC-1271 `isValidSignature`. Including optional ERC-1271 owner-delegated verification on `BasicAccount` would make ENS/smart-account identity binding native out of the box.
2. **Argument-Level Guard Constraints:** While `GuardController` checks `(target, functionSelector)` cleanly, pairing selector whitelists with optional lightweight parameter bounds (or native hook callbacks) would avoid needing adapter contracts for common DeFi limits.

---

## Uniswap Foundation Feedback

*(Submitted alongside the Uniswap Developer Feedback Form at https://developers.uniswap.org/hackathon-feedback)*

### Stack & Packages Used
- `@uniswap/v4-core@1.0.2` & `@uniswap/v4-periphery@1.0.3` (`BaseHook`, `IMsgSender`, `PoolManager`, `StateView`, `V4Quoter`)
- Sepolia `PoolManager` (`0xE03A1074c86CFeDd5C142C4F04F1a1536e203543`) + `AgentGuardHook` (`beforeSwap`)
- Uniswap Trading API (`/v1/quote`) with `X-Agent-Info` agent attribution + `Uniswap/uniswap-ai` skill schema

### What Worked Well
1. **Unified `deployments.json` & `v4-periphery` `BaseHook`:** Having canonical Sepolia v4 addresses and `IMsgSender` interfaces made writing a custom `beforeSwap` agent guardrail hook straightforward.
2. **`X-Agent-Info` & `uniswap-ai` Skills:** The standardized `SKILL.md` format in `Uniswap/uniswap-ai` and agent attribution headers fit cleanly into autonomous DeFi workflows.

### Friction Points & Feature Requests
1. **`PoolSwapTest` Caller Visibility (`IMsgSender`):** The default `PoolSwapTest` contract on Sepolia does not implement `IMsgSender.msgSender()`, so hooks enforcing per-caller limits must either deploy a custom `IUnlockCallback` + `IMsgSender` adapter (as we did with `SafeSwapAdapter`) or route exclusively through `UniversalRouter`. Providing a canonical Sepolia `IMsgSender`-enabled test router in `deployments.json` would help hook builders test faster.
2. **NPM Packaging for `v4-core` Peer Dependencies:** Installing `@uniswap/v4-core@1.0.2` in Hardhat required manually installing `solmate` as a devDependency; declaring or bundling it cleanly would streamline Hardhat/TypeScript setups.
