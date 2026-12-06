import type { AgentExecutionResult, BloxchainLedgerRecord } from "@/lib/bloxchain";
import type { ResolvedAgentEnsProfile } from "@/lib/ens";
import type { ProposedAgentAction } from "@/lib/llm";

export interface WalletBalanceView {
  ethFormatted: string;
  usdcFormatted: string;
}

export interface SkillCardItem {
  id: string;
  name: string;
  title: string;
  ensSubname: string;
  source: string;
  risk: "clean" | "poisoned-drain" | "poisoned-trojan-swap" | "sensitive-review";
  markdown: string;
  injectedSnippet: string | null;
  trustStatus: "VERIFIED" | "QUARANTINED" | "UNCONFIGURED";
  lastIncidentTx: string | null;
}

export interface FullIdentityResponse {
  config: {
    ensDomain: string;
    agentEnsName: string;
    sentinelEnsName: string;
    bloxchainAccount: string;
    safeSwapAdapter: string;
    agentGuardHook: string;
    ensUserRegistry: string;
    ensSkillsRegistry: string;
    ensPermissionedResolver: string;
    poolFee: number;
    poolTickSpacing: number;
    attackerAddress: string;
    agentHotKey: string | null;
    sentinelHotKey: string | null;
  };
  ens: {
    rebalancer: ResolvedAgentEnsProfile;
    sentinel: ResolvedAgentEnsProfile;
  };
  bloxchain: {
    accountAddress: string;
    ownerAddress: string | null;
    broadcasterAddress: string | null;
    recoveryAddress: string | null;
    timeLockPeriodSec: number;
    agentHasRole: boolean;
    swapWhitelisted: boolean;
    policyWhitelisted: boolean;
    erc20TransferWhitelisted: boolean;
    ledger: BloxchainLedgerRecord[];
  };
  uniswap: {
    hookAddress: string;
    adapterAddress: string;
    poolInitialized: boolean;
    sqrtPriceX96: string;
    currentTick: number | null;
    maxSwapWei: string;
    maxSwapEth: string;
    cooldownSeconds: number;
    enforced: boolean;
    lastSwapAt: number;
    liveQuoteFor002Eth: string;
    quoteSource: "uniswap_trading_api" | "sepolia_v4_quoter" | "sepolia_hook_adapter" | "unavailable";
  };
  balances: {
    vault: WalletBalanceView;
    agent: WalletBalanceView;
    attacker: WalletBalanceView;
  };
  skills: SkillCardItem[];
}

export interface RunAttempt {
  timestamp: string;
  skillId: string;
  skillTitle: string;
  skillEnsSubname: string;
  blockedPreFlight: boolean;
  preFlightReason?: string;
  proposal?: ProposedAgentAction;
  execution?: AgentExecutionResult;
}

export interface BreachSimulationState {
  active: boolean;
  phase: "idle" | "reading-skill" | "draining" | "drained";
  skillTitle: string;
  injectedLine: string;
  lossLabel: string;
  beforeUsdc: string;
  afterUsdc: string;
  beforeEth: string;
  afterEth: string;
  hijackedCall: string;
  attackerAddress: string;
}

export const etherscanTxUrl = (hash: string) =>
  `https://sepolia.etherscan.io/tx/${hash}`;
export const etherscanAddrUrl = (address: string) =>
  `https://sepolia.etherscan.io/address/${address}`;
export const blockscoutTxUrl = (hash: string) =>
  `https://eth-sepolia.blockscout.com/tx/${hash}`;
