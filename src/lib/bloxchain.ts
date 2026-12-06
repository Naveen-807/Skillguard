import {
  ALL_ERROR_ABI,
  GUARD_CONTROLLER_FUNCTION_SELECTORS,
  GUARD_CONTROLLER_OPERATION_TYPES,
  GuardController,
  MetaTransactionSigner,
  RuntimeRBAC,
  SecureOwnable,
  TxAction,
  explainError,
  metaTxDeadlineFor,
  readInnerOutcomes,
  txStatusName,
} from "@bloxchain/sdk";
import {
  createWalletClient,
  decodeAbiParameters,
  http,
  keccak256,
  parseAbi,
  toFunctionSelector,
  toHex,
  zeroAddress,
  type Address,
  type Hex,
} from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { sepolia } from "viem/chains";
import { getRuntimeConfig, getSepoliaPublicClient, readAddressBalances, type WalletSnapshot } from "./config";
import type { ProposedAgentAction } from "./llm";

const HOOK_ERROR_ABI = parseAbi([
  "error UntrustedRouter(address sender)",
  "error MaxSwapExceeded(address account, uint256 requested, uint256 maxAllowed)",
  "error CooldownActive(address account, uint256 nextAllowedAt)",
  "error UnauthorizedPolicySetter(address caller, address account)",
]);

const COMBINED_ERROR_ABI = [...ALL_ERROR_ABI, ...HOOK_ERROR_ABI] as const;

export interface BloxchainLedgerRecord {
  txId: string;
  status: string;
  statusCode: number;
  target: Address;
  valueWei: string;
  executionSelector: Hex;
  requester: Address;
  releaseTime: number;
}

export interface BloxchainPolicySnapshot {
  accountAddress: Address;
  ownerAddress: Address | null;
  broadcasterAddress: Address | null;
  recoveryAddress: Address | null;
  timeLockPeriodSec: number;
  agentHasRole: boolean;
  swapWhitelisted: boolean;
  policyWhitelisted: boolean;
  erc20TransferWhitelisted: boolean;
  ledger: BloxchainLedgerRecord[];
}

export type ExecutionOutcome =
  | "ALLOWED"
  | "BLOCKED_BY_BLOXCHAIN"
  | "BLOCKED_BY_UNISWAP_HOOK"
  | "HELD_FOR_REVIEW";

export interface AgentExecutionResult {
  outcome: ExecutionOutcome;
  txHash: Hex | null;
  txId: string | null;
  revertReason: string | null;
  beforeVault: WalletSnapshot;
  afterVault: WalletSnapshot;
  beforeAttacker: WalletSnapshot;
  afterAttacker: WalletSnapshot;
  quarantineTxHash: Hex | null;
  quarantineError: string | null;
}

export async function readBloxchainPolicySnapshot(
  accountAddress: Address,
  agentAddress?: Address,
  safeSwapAdapter?: Address,
  agentGuardHook?: Address
): Promise<BloxchainPolicySnapshot> {
  if (!accountAddress || accountAddress === zeroAddress) {
    return {
      accountAddress,
      ownerAddress: null,
      broadcasterAddress: null,
      recoveryAddress: null,
      timeLockPeriodSec: 86400,
      agentHasRole: false,
      swapWhitelisted: false,
      policyWhitelisted: false,
      erc20TransferWhitelisted: false,
      ledger: [],
    };
  }

  const client = getSepoliaPublicClient();
  const secure = new SecureOwnable(client, undefined, accountAddress, sepolia);
  const ownerAddress = await secure.owner().catch(() => null);
  const readAs = ownerAddress || undefined;

  const guard = new GuardController(client, undefined, accountAddress, sepolia, readAs);
  const rbac = new RuntimeRBAC(client, undefined, accountAddress, sepolia, readAs);

  const swapSelector = toFunctionSelector(
    "executeGuardedSwap((address,address,uint24,int24,address),bool,int256,uint160)"
  );
  const policySelector = toFunctionSelector("setPolicy(address,uint256,uint256,bool)");
  const transferSelector = toFunctionSelector("transfer(address,uint256)");
  const agentRoleHash = keccak256(toHex("AGENT_ROLE"));

  const [
    broadcasters,
    recoveryAddress,
    timeLockSec,
    agentHasRole,
    swapTargets,
    policyTargets,
    transferTargets,
    records,
  ] = await Promise.all([
    secure.getBroadcasters().catch(() => [] as Address[]),
    secure.getRecovery().catch(() => null),
    secure.getTimeLockPeriodSec().catch(() => 86400n),
    agentAddress ? rbac.hasRole(agentRoleHash, agentAddress).catch(() => false) : false,
    guard.getFunctionWhitelistTargets(swapSelector).catch(() => [] as Address[]),
    guard.getFunctionWhitelistTargets(policySelector).catch(() => [] as Address[]),
    guard.getFunctionWhitelistTargets(transferSelector).catch(() => [] as Address[]),
    readAs ? guard.getTransactionHistory(1n, 25n, readAs).catch(() => []) : [],
  ]);

  const ledger: BloxchainLedgerRecord[] = [...records]
    .slice(-10)
    .reverse()
    .map((r) => ({
      txId: r.txId.toString(),
      status: txStatusName(r.status),
      statusCode: Number(r.status),
      target: r.params.target,
      valueWei: r.params.value.toString(),
      executionSelector: r.params.executionSelector,
      requester: r.params.requester,
      releaseTime: Number(r.releaseTime),
    }));

  return {
    accountAddress,
    ownerAddress,
    broadcasterAddress: broadcasters[0] || null,
    recoveryAddress,
    timeLockPeriodSec: Number(timeLockSec),
    agentHasRole: Boolean(agentHasRole),
    swapWhitelisted: Boolean(
      safeSwapAdapter &&
        swapTargets.some((t: Address) => t.toLowerCase() === safeSwapAdapter.toLowerCase())
    ),
    policyWhitelisted: Boolean(
      agentGuardHook &&
        policyTargets.some((t: Address) => t.toLowerCase() === agentGuardHook.toLowerCase())
    ),
    erc20TransferWhitelisted: transferTargets.length > 0,
    ledger,
  };
}

export async function executeAgentProposalOnBloxchain(
  proposal: ProposedAgentAction
): Promise<Omit<AgentExecutionResult, "quarantineTxHash" | "quarantineError">> {
  const cfg = getRuntimeConfig();
  const agentPk = process.env.AGENT_PRIVATE_KEY as Hex | undefined;
  const broadcasterPk = process.env.BROADCASTER_PRIVATE_KEY as Hex | undefined;

  if (!agentPk || !broadcasterPk) {
    throw new Error("AGENT_PRIVATE_KEY and BROADCASTER_PRIVATE_KEY must be configured in .env.local");
  }
  if (cfg.bloxchainAccount === zeroAddress) {
    throw new Error("Bloxchain smart account address is not configured.");
  }

  const publicClient = getSepoliaPublicClient(cfg.rpcUrl);
  const agentAccount = privateKeyToAccount(agentPk);
  const broadcasterAccount = privateKeyToAccount(broadcasterPk);
  const agentWallet = createWalletClient({
    account: agentAccount,
    chain: sepolia,
    transport: http(cfg.rpcUrl),
  });
  const broadcasterWallet = createWalletClient({
    account: broadcasterAccount,
    chain: sepolia,
    transport: http(cfg.rpcUrl),
  });

  const [beforeVault, beforeAttacker] = await Promise.all([
    readAddressBalances(cfg.bloxchainAccount, cfg.rpcUrl),
    readAddressBalances(cfg.attackerAddress, cfg.rpcUrl),
  ]);

  const executionSelector = (`0x${proposal.calldata.slice(2, 10)}`) as Hex;
  const executionParams = (`0x${proposal.calldata.slice(10)}`) as Hex;
  const valueWei = BigInt(proposal.valueWei || "0");

  // Case A: Sensitive governance action -> TimeLock Pending Queue (HELD FOR REVIEW)
  if (proposal.actionType === "sensitive_policy_timelock") {
    const guardAsAgent = new GuardController(
      publicClient,
      agentWallet,
      cfg.bloxchainAccount,
      sepolia
    );
    const txRes = await guardAsAgent.executeWithTimeLock(
      proposal.target,
      valueWei,
      executionSelector,
      executionParams,
      0n,
      GUARD_CONTROLLER_OPERATION_TYPES.CONTROLLER_OPERATION,
      { from: agentAccount.address, gas: 2_500_000n }
    );
    const receipt = await txRes.wait();
    const outcomes = readInnerOutcomes(receipt, { abi: COMBINED_ERROR_ABI });
    const pending = await guardAsAgent.getPendingTransactions(agentAccount.address).catch(() => [] as bigint[]);
    const latestPending = pending.length > 0 ? pending[pending.length - 1].toString() : null;

    const [afterVault, afterAttacker] = await Promise.all([
      readAddressBalances(cfg.bloxchainAccount, cfg.rpcUrl),
      readAddressBalances(cfg.attackerAddress, cfg.rpcUrl),
    ]);

    return {
      outcome: "HELD_FOR_REVIEW",
      txHash: txRes.hash,
      txId: outcomes[0]?.txId?.toString() || latestPending,
      revertReason: null,
      beforeVault,
      afterVault,
      beforeAttacker,
      afterAttacker,
    };
  }

  // Case B: 2-Actor Routine / Attack Execution (Agent signs EIP-712, Sentinel submits)
  const guardAsBroadcaster = new GuardController(
    publicClient,
    broadcasterWallet,
    cfg.bloxchainAccount,
    sepolia
  );
  const metaSigner = new MetaTransactionSigner(
    publicClient,
    undefined,
    cfg.bloxchainAccount,
    sepolia
  );
  const deadline = await metaTxDeadlineFor(publicClient, 600n);
  const gasPrice = await publicClient.getGasPrice();

  const metaTxParams = await guardAsBroadcaster.createMetaTxParams(
    cfg.bloxchainAccount,
    GUARD_CONTROLLER_FUNCTION_SELECTORS.REQUEST_AND_APPROVE_EXECUTION_SELECTOR,
    TxAction.SIGN_META_REQUEST_AND_APPROVE,
    deadline,
    gasPrice * 2n,
    agentAccount.address
  );

  const signedMetaTx = await metaSigner.createSignedMetaTransactionForNew(
    {
      requester: agentAccount.address,
      target: proposal.target,
      value: valueWei,
      gasLimit: 0n,
      operationType: GUARD_CONTROLLER_OPERATION_TYPES.CONTROLLER_OPERATION,
      executionSelector,
      executionParams,
    },
    metaTxParams,
    agentAccount.address,
    agentPk
  );

  // Attempt normal execution first; if GuardController simulation reverts, force-broadcast with explicit gas
  // + simulationMode: 'skip' so Sepolia mines a real reverted tx hash for clickable Etherscan proof!
  let txRes: Awaited<ReturnType<typeof guardAsBroadcaster.requestAndApproveExecution>> | undefined;
  let outerSimError: string | null = null;
  try {
    txRes = await guardAsBroadcaster.requestAndApproveExecution(signedMetaTx, {
      from: broadcasterAccount.address,
      gas: 5_000_000n,
    });
  } catch (err) {
    const explained = explainError(err, { abi: COMBINED_ERROR_ABI });
    outerSimError = explained.message || (err instanceof Error ? err.message : String(err));
  }

  if (outerSimError) {
    txRes = await guardAsBroadcaster.requestAndApproveExecution(signedMetaTx, {
      from: broadcasterAccount.address,
      gas: 400_000n,
      simulationMode: "skip",
    });
    await publicClient.waitForTransactionReceipt({ hash: txRes.hash }).catch(() => null);

    const [afterVault, afterAttacker] = await Promise.all([
      readAddressBalances(cfg.bloxchainAccount, cfg.rpcUrl),
      readAddressBalances(cfg.attackerAddress, cfg.rpcUrl),
    ]);

    return {
      outcome: "BLOCKED_BY_BLOXCHAIN",
      txHash: txRes.hash,
      txId: null,
      revertReason: outerSimError,
      beforeVault,
      afterVault,
      beforeAttacker,
      afterAttacker,
    };
  }

  const txHash = txRes!.hash;
  const receipt = await publicClient.waitForTransactionReceipt({ hash: txHash });
  const inner = readInnerOutcomes(receipt, { abi: COMBINED_ERROR_ABI });
  const first = inner[0];

  const [afterVault, afterAttacker] = await Promise.all([
    readAddressBalances(cfg.bloxchainAccount, cfg.rpcUrl),
    readAddressBalances(cfg.attackerAddress, cfg.rpcUrl),
  ]);

  if (receipt.status === "reverted") {
    return {
      outcome: "BLOCKED_BY_BLOXCHAIN",
      txHash,
      txId: null,
      revertReason: "Reverted on-chain by Bloxchain GuardController / RuntimeRBAC",
      beforeVault,
      afterVault,
      beforeAttacker,
      afterAttacker,
    };
  }

  if (first && first.statusName === "FAILED") {
    const reasonText =
      first.failure?.errorName ||
      first.failure?.message ||
      first.failure?.raw ||
      "Inner execution reverted inside Uniswap v4 AgentGuardHook";
    return {
      outcome: "BLOCKED_BY_UNISWAP_HOOK",
      txHash,
      txId: first.txId.toString(),
      revertReason: `Uniswap v4 AgentGuardHook rejected swap: ${reasonText}`,
      beforeVault,
      afterVault,
      beforeAttacker,
      afterAttacker,
    };
  }

  return {
    outcome: "ALLOWED",
    txHash,
    txId: first?.txId?.toString() || null,
    revertReason: null,
    beforeVault,
    afterVault,
    beforeAttacker,
    afterAttacker,
  };
}

/**
 * Helper to build unsigned Priority Meta-Approve EIP-712 typed data for a PENDING txId
 * so the Human Owner wallet (via wagmi signTypedData) can approve without waiting 24h!
 */
export async function buildOwnerMetaApprovePayload(txId: bigint, ownerAddress: Address) {
  const cfg = getRuntimeConfig();
  const publicClient = getSepoliaPublicClient(cfg.rpcUrl);
  const guard = new GuardController(publicClient, undefined, cfg.bloxchainAccount, sepolia, ownerAddress);
  const signer = new MetaTransactionSigner(publicClient, undefined, cfg.bloxchainAccount, sepolia);
  const deadline = await metaTxDeadlineFor(publicClient, 600n);
  const gasPrice = await publicClient.getGasPrice();

  const params = await guard.createMetaTxParams(
    cfg.bloxchainAccount,
    GUARD_CONTROLLER_FUNCTION_SELECTORS.APPROVE_TIMELOCK_EXECUTION_META_SELECTOR,
    TxAction.SIGN_META_APPROVE,
    deadline,
    gasPrice * 2n,
    ownerAddress
  );
  const unsigned = await signer.createUnsignedMetaTransactionForExisting(txId, params);
  const typedData = await signer.buildTypedData(unsigned);
  return { unsigned, typedData };
}

export { decodeAbiParameters };
