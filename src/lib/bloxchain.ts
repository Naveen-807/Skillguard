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
  decodeErrorResult,
  formatEther,
  http,
  keccak256,
  parseAbi,
  parseAbiItem,
  toFunctionSelector,
  toHex,
  zeroAddress,
  type Address,
  type Hex,
} from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { sepolia } from "viem/chains";
import { SEPOLIA_PROTOCOL_ADDRESSES } from "@/config/contracts.sepolia";
import { getRuntimeConfig, getSepoliaPublicClient, readAddressBalances, type WalletSnapshot } from "./config";
import type { ProposedAgentAction } from "./llm";

const HOOK_ERROR_ABI = parseAbi([
  "error WrappedError(address target, bytes4 selector, bytes reason, bytes details)",
  "error UntrustedRouter(address sender)",
  "error MaxSwapExceeded(address account, uint256 requested, uint256 maxAllowed)",
  "error CooldownActive(address account, uint256 nextAllowedAt)",
  "error UnauthorizedPolicySetter(address caller, address account)",
]);

const COMBINED_ERROR_ABI = [...ALL_ERROR_ABI, ...HOOK_ERROR_ABI] as const;

// Persistent in-memory cache of txId -> Sepolia receipt metadata so transient RPC getLogs limits never erase links
const txMetaCache = new Map<string, { txHash: Hex; blockNumber: number }>();

function extractRevertData(err: unknown): Hex | undefined {
  let cur: unknown = err;
  for (let i = 0; i < 6 && cur && typeof cur === "object"; i++) {
    const rec = cur as Record<string, unknown>;
    if (typeof rec.data === "string" && rec.data.startsWith("0x") && rec.data.length > 10) {
      return rec.data as Hex;
    }
    if (typeof rec.raw === "string" && rec.raw.startsWith("0x") && rec.raw.length > 10) {
      return rec.raw as Hex;
    }
    cur = rec.cause;
  }
  return undefined;
}

async function probeDirectHookRevert(
  publicClient: ReturnType<typeof getSepoliaPublicClient>,
  fromAccount: Address,
  target: Address,
  data: Hex,
  value: bigint
): Promise<Hex | undefined> {
  try {
    await publicClient.call({ account: fromAccount, to: target, data, value });
    return undefined;
  } catch (err) {
    return extractRevertData(err);
  }
}

export interface BloxchainLedgerRecord {
  txId: string;
  status: string;
  statusCode: number;
  target: Address;
  valueWei: string;
  executionSelector: Hex;
  humanLabel: string;
  txHash: Hex | null;
  blockNumber: number | null;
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
  blockNumber: number | null;
  gasUsed: string | null;
  txId: string | null;
  revertReason: string | null;
  beforeVault: WalletSnapshot;
  afterVault: WalletSnapshot;
  beforeAttacker: WalletSnapshot;
  afterAttacker: WalletSnapshot;
  quarantineTxHash: Hex | null;
  quarantineError: string | null;
}

function describeBloxchainSelector(selector: Hex, valueWei: bigint): string {
  const s = selector.toLowerCase();
  if (s === "0x51789c80") {
    return valueWei > 0n
      ? `Swap ${Number(formatEther(valueWei)).toFixed(3)} ETH → USDC`
      : "ETH → USDC Swap";
  }
  if (s === "0xb61f882a") return "Set v4 Hook Swap Cap";
  if (s === "0x0be9292f") return "GuardController Whitelist";
  if (s === "0xb8fa7b40") return "RuntimeRBAC Role Policy";
  if (s === "0xa9059cbb") return "ERC20.transfer (Blocked)";
  if (s === "0x095ea7b3") return "ERC20.approve (Blocked)";
  return `Contract Call (${selector})`;
}

function formatHookRevertReason(raw?: Hex, fallback?: string): string {
  if (!raw || raw === "0x") {
    return fallback || "Uniswap v4 AgentGuardHook rejected swap";
  }
  const formatInner = (innerHex: Hex): string | null => {
    try {
      const dec = decodeErrorResult({ abi: HOOK_ERROR_ABI, data: innerHex });
      if (dec.errorName === "MaxSwapExceeded") {
        const [, requested, maxAllowed] = dec.args as [Address, bigint, bigint];
        return `MaxSwapExceeded: Agent tried to swap ${formatEther(requested)} ETH, exceeding the ${formatEther(maxAllowed)} ETH AgentGuardHook cap.`;
      }
      if (dec.errorName === "CooldownActive") {
        const [, nextAt] = dec.args as [Address, bigint];
        return `CooldownActive: 15s swap cooldown active until timestamp ${nextAt.toString()}.`;
      }
      if (dec.errorName === "UntrustedRouter") {
        return `UntrustedRouter: Sender ${dec.args[0]} is not an authorized SafeSwapAdapter.`;
      }
      if (dec.errorName === "UnauthorizedPolicySetter") {
        return `UnauthorizedPolicySetter: Caller cannot modify hook policy.`;
      }
    } catch {
      // Not directly a hook error; check WrappedError below
    }
    return null;
  };

  const direct = formatInner(raw);
  if (direct) return direct;

  try {
    const outer = decodeErrorResult({ abi: HOOK_ERROR_ABI, data: raw });
    if (outer.errorName === "WrappedError") {
      const innerReason = outer.args[2] as Hex;
      const unwrapped = formatInner(innerReason);
      if (unwrapped) return unwrapped;
      return `Uniswap v4 Hook reverted (${innerReason.slice(0, 10)})`;
    }
  } catch {
    // Fall back cleanly
  }
  return fallback || `Uniswap v4 AgentGuardHook rejected swap (${raw.slice(0, 10)})`;
}

function extractTxIdFromReceiptLogs(
  logs: readonly { address: Address; topics: readonly Hex[] }[],
  accountAddress: Address
): string | null {
  const factoryAddr = SEPOLIA_PROTOCOL_ADDRESSES.BLOXCHAIN.BasicFactory.toLowerCase();
  for (const log of logs) {
    if (log.address.toLowerCase() === factoryAddr && log.topics.length >= 3) {
      try {
        return BigInt(log.topics[2]).toString();
      } catch {
        // ignore
      }
    }
    if (log.address.toLowerCase() === accountAddress.toLowerCase() && log.topics.length >= 2) {
      try {
        const n = BigInt(log.topics[1]);
        if (n > 0n && n < 1_000_000n) return n.toString();
      } catch {
        // ignore
      }
    }
  }
  return null;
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

  try {
    const latestBlock = await client.getBlockNumber();
    const fromBlock = latestBlock > 9_000n ? latestBlock - 9_000n : 0n;
    const factoryLogs = await client.getLogs({
      address: SEPOLIA_PROTOCOL_ADDRESSES.BLOXCHAIN.BasicFactory,
      event: parseAbiItem(
        "event CloneEventForwarded(address indexed cloneAddress, uint256 indexed txId, bytes4 indexed functionSelector, uint8 status, address requester, address target, bytes32 operationType, bytes32 resultHash)"
      ),
      args: { cloneAddress: accountAddress },
      fromBlock,
      toBlock: latestBlock,
    });
    for (const l of factoryLogs) {
      if (l.args.txId !== undefined && l.transactionHash) {
        const entry = {
          txHash: l.transactionHash,
          blockNumber: Number(l.blockNumber),
        };
        txMetaCache.set(`${accountAddress.toLowerCase()}:${l.args.txId.toString()}`, entry);
      }
    }
  } catch {
    // RPC log window lookup optional; preserve cached entries below
  }

  const ledger: BloxchainLedgerRecord[] = [...records]
    .slice(-10)
    .reverse()
    .map((r) => {
      const id = r.txId.toString();
      const meta = txMetaCache.get(`${accountAddress.toLowerCase()}:${id}`);
      return {
        txId: id,
        status: txStatusName(r.status),
        statusCode: Number(r.status),
        target: r.params.target,
        valueWei: r.params.value.toString(),
        executionSelector: r.params.executionSelector,
        humanLabel: describeBloxchainSelector(r.params.executionSelector, r.params.value),
        txHash: meta?.txHash || null,
        blockNumber: meta?.blockNumber || null,
        requester: r.params.requester,
        releaseTime: Number(r.releaseTime),
      };
    });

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
    const logTxId = extractTxIdFromReceiptLogs(receipt.logs, cfg.bloxchainAccount);
    const pending = await guardAsAgent
      .getPendingTransactions(broadcasterAccount.address)
      .catch(() => [] as bigint[]);
    const latestPending = pending.length > 0 ? pending[pending.length - 1].toString() : null;

    const [afterVault, afterAttacker] = await Promise.all([
      readAddressBalances(cfg.bloxchainAccount, cfg.rpcUrl),
      readAddressBalances(cfg.attackerAddress, cfg.rpcUrl),
    ]);

    return {
      outcome: "HELD_FOR_REVIEW",
      txHash: txRes.hash,
      blockNumber: Number(receipt.blockNumber),
      gasUsed: receipt.gasUsed.toString(),
      txId: outcomes[0]?.txId?.toString() || logTxId || latestPending,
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
    const revertReceipt = await publicClient.waitForTransactionReceipt({ hash: txRes.hash }).catch(() => null);

    const [afterVault, afterAttacker] = await Promise.all([
      readAddressBalances(cfg.bloxchainAccount, cfg.rpcUrl),
      readAddressBalances(cfg.attackerAddress, cfg.rpcUrl),
    ]);

    return {
      outcome: "BLOCKED_BY_BLOXCHAIN",
      txHash: txRes.hash,
      blockNumber: revertReceipt ? Number(revertReceipt.blockNumber) : null,
      gasUsed: revertReceipt ? revertReceipt.gasUsed.toString() : null,
      txId: null,
      revertReason: `Bloxchain GuardController denied ${proposal.functionSignature}: ERC-20 transfers are blocked on-chain (${outerSimError}).`,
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
  const logTxId = extractTxIdFromReceiptLogs(receipt.logs, cfg.bloxchainAccount);
  const resolvedId = first?.txId?.toString() || logTxId;
  if (resolvedId) {
    txMetaCache.set(`${cfg.bloxchainAccount.toLowerCase()}:${resolvedId}`, {
      txHash,
      blockNumber: Number(receipt.blockNumber),
    });
  }

  const [afterVault, afterAttacker] = await Promise.all([
    readAddressBalances(cfg.bloxchainAccount, cfg.rpcUrl),
    readAddressBalances(cfg.attackerAddress, cfg.rpcUrl),
  ]);

  if (receipt.status === "reverted") {
    return {
      outcome: "BLOCKED_BY_BLOXCHAIN",
      txHash,
      blockNumber: Number(receipt.blockNumber),
      gasUsed: receipt.gasUsed.toString(),
      txId: logTxId,
      revertReason: "Reverted on-chain by Bloxchain GuardController / RuntimeRBAC",
      beforeVault,
      afterVault,
      beforeAttacker,
      afterAttacker,
    };
  }

  if (first && first.statusName === "FAILED") {
    let rawErr = first.failure?.raw as Hex | undefined;
    if (!rawErr || first.failure?.errorName === "Unknown") {
      rawErr = await probeDirectHookRevert(
        publicClient,
        cfg.bloxchainAccount,
        proposal.target,
        proposal.calldata,
        valueWei
      );
    }
    const reasonText = formatHookRevertReason(
      rawErr,
      first.failure?.errorName !== "Unknown"
        ? first.failure?.errorName || first.failure?.message
        : undefined
    );
    return {
      outcome: "BLOCKED_BY_UNISWAP_HOOK",
      txHash,
      blockNumber: Number(receipt.blockNumber),
      gasUsed: receipt.gasUsed.toString(),
      txId: first.txId.toString(),
      revertReason: reasonText,
      beforeVault,
      afterVault,
      beforeAttacker,
      afterAttacker,
    };
  }

  return {
    outcome: "ALLOWED",
    txHash,
    blockNumber: Number(receipt.blockNumber),
    gasUsed: receipt.gasUsed.toString(),
    txId: first?.txId?.toString() || logTxId,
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
