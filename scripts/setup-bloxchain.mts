import "dotenv/config";
import fs from "node:fs";
import path from "node:path";
import official from "@bloxchain/contracts/official-deployed-addresses.json" with { type: "json" };
import {
  BasicFactory,
  GuardConfigActionType,
  GuardController,
  MetaTransactionSigner,
  RoleConfigActionType,
  RuntimeRBAC,
  TxAction,
  basicFactorySendGasLimit,
  createBitmapFromActions,
  encodeAddFunctionToRole,
  encodeAddTargetToWhitelist,
  encodeAddWallet,
  encodeCreateRole,
  encodeRegisterFunction,
  getOfficialAddress,
  getOfficialBasicMint,
  guardConfigBatchExecutionParams,
  GUARD_CONTROLLER_FUNCTION_SELECTORS,
  GUARD_CONTROLLER_OPERATION_TYPES,
  metaTxDeadlineFor,
  resolveOfficialNetwork,
  roleConfigBatchExecutionParams,
  ROLES,
  RUNTIME_RBAC_FUNCTION_SELECTORS,
  RUNTIME_RBAC_OPERATION_TYPES,
} from "@bloxchain/sdk";
import {
  createPublicClient,
  createWalletClient,
  http,
  keccak256,
  parseAbi,
  parseEther,
  parseUnits,
  toFunctionSelector,
  toHex,
  type Address,
  type Hex,
} from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { sepolia } from "viem/chains";
import { SEPOLIA_TOKENS } from "../src/config/tokens.sepolia";

const ERC20_ABI = parseAbi([
  "function balanceOf(address owner) view returns (uint256)",
  "function transfer(address to, uint256 amount) returns (bool)",
]);

const HOOK_ABI = parseAbi([
  "function setPolicy(address account, uint256 maxSwapWei, uint256 cooldownSec, bool enforced)",
]);

async function main() {
  const ownerPk = process.env.OWNER_PRIVATE_KEY as Hex | undefined;
  const agentPk = process.env.AGENT_PRIVATE_KEY as Hex | undefined;
  const broadcasterPk = process.env.BROADCASTER_PRIVATE_KEY as Hex | undefined;
  if (!ownerPk || !agentPk || !broadcasterPk) {
    throw new Error("OWNER_PRIVATE_KEY, AGENT_PRIVATE_KEY, and BROADCASTER_PRIVATE_KEY are required");
  }

  const rpcUrl = process.env.SEPOLIA_RPC_URL || "https://ethereum-sepolia-rpc.publicnode.com";
  const ownerAccount = privateKeyToAccount(ownerPk);
  const agentAccount = privateKeyToAccount(agentPk);
  const broadcasterAccount = privateKeyToAccount(broadcasterPk);
  const recoveryAddress = (process.env.RECOVERY_ADDRESS || ownerAccount.address) as Address;

  const publicClient = createPublicClient({ chain: sepolia, transport: http(rpcUrl) });
  const ownerWallet = createWalletClient({ account: ownerAccount, chain: sepolia, transport: http(rpcUrl) });
  const broadcasterWallet = createWalletClient({
    account: broadcasterAccount,
    chain: sepolia,
    transport: http(rpcUrl),
  });

  const deployPath = path.join(process.cwd(), "src", "config", "deployments.sepolia.json");
  if (!fs.existsSync(deployPath)) {
    throw new Error("Run `npm run deploy:v4` first so SafeSwapAdapter and AgentGuardHook addresses exist.");
  }
  const deployments = JSON.parse(fs.readFileSync(deployPath, "utf8"));
  const safeSwapAdapter = deployments.safeSwapAdapter as Address;
  const agentGuardHook = deployments.agentGuardHook as Address;

  const officialNet = resolveOfficialNetwork(official as never, 11155111);
  const { factory: factoryAddress } = getOfficialBasicMint(officialNet);
  const sendGasLimit = basicFactorySendGasLimit(officialNet);
  const rbacDefAddr = getOfficialAddress(officialNet, "RuntimeRBACDefinitions");
  const guardDefAddr = getOfficialAddress(officialNet, "GuardControllerDefinitions");

  let accountAddress = (process.env.NEXT_PUBLIC_BLOXCHAIN_ACCOUNT || deployments.bloxchainAccount) as
    | Address
    | undefined;

  if (!accountAddress) {
    console.log(`Cloning BasicAccount from official BasicFactory ${factoryAddress}...`);
    const factory = new BasicFactory(publicClient, ownerWallet, factoryAddress, sepolia, sendGasLimit);
    const mintRes = await factory.cloneBlox(
      {
        initialOwner: ownerAccount.address,
        broadcaster: broadcasterAccount.address,
        recovery: recoveryAddress,
        timeLockPeriodSec: 86400n,
      },
      { from: ownerAccount.address, simulationMode: "skip" }
    );
    const mintReceipt = await mintRes.wait();
    accountAddress = factory.cloneAddressFromReceipt(mintReceipt) ?? undefined;
    if (!accountAddress) throw new Error("BloxCloned event not found in BasicFactory mint receipt");
    console.log(`Bloxchain BasicAccount cloned: ${accountAddress} (tx: ${mintRes.hash})`);
  } else {
    console.log(`Using existing Bloxchain BasicAccount: ${accountAddress}`);
  }

  const guardReader = new GuardController(publicClient, broadcasterWallet, accountAddress, sepolia);
  const rbacWriter = new RuntimeRBAC(publicClient, broadcasterWallet, accountAddress, sepolia);
  const metaSigner = new MetaTransactionSigner(publicClient, undefined, accountAddress, sepolia);
  const deadline = await metaTxDeadlineFor(publicClient, 600n);
  const gasPrice = await publicClient.getGasPrice();
  const maxGasPrice = gasPrice * 2n;

  const swapSig = "executeGuardedSwap((address,address,uint24,int24,address),bool,int256,uint160)";
  const swapSelector = toFunctionSelector(swapSig);
  const policySig = "setPolicy(address,uint256,uint256,bool)";
  const policySelector = toFunctionSelector(policySig);

  // 1. Register functions & whitelist targets via GuardController batch (skip if already configured)
  const existingSwapTargets = await guardReader.getFunctionWhitelistTargets(swapSelector, ownerAccount.address).catch(() => [] as Address[]);
  const swapAlreadyWhitelisted = existingSwapTargets.some((t) => t.toLowerCase() === safeSwapAdapter.toLowerCase());
  if (!swapAlreadyWhitelisted) {
    const guardActions = [
      {
        actionType: GuardConfigActionType.REGISTER_FUNCTION,
        data: encodeRegisterFunction(publicClient, guardDefAddr, swapSig, "SAFE_UNISWAP_V4_SWAP", [
          TxAction.SIGN_META_REQUEST_AND_APPROVE,
          TxAction.EXECUTE_META_REQUEST_AND_APPROVE,
        ]),
      },
      {
        actionType: GuardConfigActionType.ADD_TARGET_TO_WHITELIST,
        data: encodeAddTargetToWhitelist(publicClient, guardDefAddr, swapSelector, safeSwapAdapter),
      },
      {
        actionType: GuardConfigActionType.REGISTER_FUNCTION,
        data: encodeRegisterFunction(publicClient, guardDefAddr, policySig, "UPDATE_HOOK_POLICY", [
          TxAction.EXECUTE_TIME_DELAY_REQUEST,
          TxAction.EXECUTE_TIME_DELAY_CANCEL,
          TxAction.SIGN_META_APPROVE,
          TxAction.EXECUTE_META_APPROVE,
        ]),
      },
      {
        actionType: GuardConfigActionType.ADD_TARGET_TO_WHITELIST,
        data: encodeAddTargetToWhitelist(publicClient, guardDefAddr, policySelector, agentGuardHook),
      },
    ];

    const guardParams = guardConfigBatchExecutionParams(publicClient, guardDefAddr, guardActions);
    const guardMetaTxParams = await guardReader.createMetaTxParams(
      accountAddress,
      GUARD_CONTROLLER_FUNCTION_SELECTORS.GUARD_CONFIG_BATCH_META_SELECTOR,
      TxAction.SIGN_META_REQUEST_AND_APPROVE,
      deadline,
      maxGasPrice,
      ownerAccount.address
    );
    const signedGuardMetaTx = await metaSigner.createSignedMetaTransactionForNew(
      {
        requester: ownerAccount.address,
        target: accountAddress,
        value: 0n,
        gasLimit: 0n,
        operationType: GUARD_CONTROLLER_OPERATION_TYPES.CONTROLLER_CONFIG_BATCH,
        executionSelector: GUARD_CONTROLLER_FUNCTION_SELECTORS.GUARD_CONFIG_BATCH_EXECUTE_SELECTOR,
        executionParams: guardParams,
      },
      guardMetaTxParams,
      ownerAccount.address,
      ownerPk
    );

    // Explicit gas bypasses eth_estimateGas trap where EngineBlox catches inner OOG
    const guardTx = await guardReader.guardConfigBatchRequestAndApprove(signedGuardMetaTx, {
      from: broadcasterAccount.address,
      gas: 20_000_000n,
    });
    await guardReader.waitForTransactionAndAssertInner(guardTx);
    console.log(`GuardController registered & whitelisted SafeSwapAdapter + AgentGuardHook (tx: ${guardTx.hash})`);
  } else {
    console.log("GuardController whitelist already configured.");
  }

  // 2. Create AGENT_ROLE & grant least-privilege permissions via RuntimeRBAC batch
  const agentRoleName = "AGENT_ROLE";
  const agentRoleHash = keccak256(toHex(agentRoleName));
  const broadcasterRoleHash = keccak256(toHex("BROADCASTER_ROLE"));
  const ownerRoleHash = keccak256(toHex("OWNER_ROLE"));

  const agentAlreadyInRole = await rbacWriter.hasRole(agentRoleHash, agentAccount.address).catch(() => false);
  if (!agentAlreadyInRole) {
    const roleActions = [
      {
        actionType: RoleConfigActionType.CREATE_ROLE,
        data: encodeCreateRole(publicClient, rbacDefAddr, agentRoleName, 5n),
      },
      {
        actionType: RoleConfigActionType.ADD_WALLET,
        data: encodeAddWallet(publicClient, rbacDefAddr, agentRoleHash, agentAccount.address),
      },
      {
        actionType: RoleConfigActionType.ADD_FUNCTION_TO_ROLE,
        data: encodeAddFunctionToRole(publicClient, rbacDefAddr, agentRoleHash, {
          functionSelector: GUARD_CONTROLLER_FUNCTION_SELECTORS.REQUEST_AND_APPROVE_EXECUTION_SELECTOR,
          grantedActionsBitmap: createBitmapFromActions([TxAction.SIGN_META_REQUEST_AND_APPROVE]),
          handlerForSelectors: [GUARD_CONTROLLER_FUNCTION_SELECTORS.REQUEST_AND_APPROVE_EXECUTION_SELECTOR],
        }),
      },
      {
        actionType: RoleConfigActionType.ADD_FUNCTION_TO_ROLE,
        data: encodeAddFunctionToRole(publicClient, rbacDefAddr, agentRoleHash, {
          functionSelector: GUARD_CONTROLLER_FUNCTION_SELECTORS.EXECUTE_WITH_TIMELOCK_SELECTOR,
          grantedActionsBitmap: createBitmapFromActions([TxAction.EXECUTE_TIME_DELAY_REQUEST]),
          handlerForSelectors: [GUARD_CONTROLLER_FUNCTION_SELECTORS.EXECUTE_WITH_TIMELOCK_SELECTOR],
        }),
      },
      {
        actionType: RoleConfigActionType.ADD_FUNCTION_TO_ROLE,
        data: encodeAddFunctionToRole(publicClient, rbacDefAddr, agentRoleHash, {
          functionSelector: swapSelector,
          grantedActionsBitmap: createBitmapFromActions([TxAction.SIGN_META_REQUEST_AND_APPROVE]),
        }),
      },
      {
        actionType: RoleConfigActionType.ADD_FUNCTION_TO_ROLE,
        data: encodeAddFunctionToRole(publicClient, rbacDefAddr, agentRoleHash, {
          functionSelector: policySelector,
          grantedActionsBitmap: createBitmapFromActions([TxAction.EXECUTE_TIME_DELAY_REQUEST]),
        }),
      },
      {
        actionType: RoleConfigActionType.ADD_FUNCTION_TO_ROLE,
        data: encodeAddFunctionToRole(publicClient, rbacDefAddr, broadcasterRoleHash, {
          functionSelector: swapSelector,
          grantedActionsBitmap: createBitmapFromActions([TxAction.EXECUTE_META_REQUEST_AND_APPROVE]),
        }),
      },
      {
        actionType: RoleConfigActionType.ADD_FUNCTION_TO_ROLE,
        data: encodeAddFunctionToRole(publicClient, rbacDefAddr, ownerRoleHash, {
          functionSelector: policySelector,
          grantedActionsBitmap: createBitmapFromActions([
            TxAction.EXECUTE_TIME_DELAY_CANCEL,
            TxAction.SIGN_META_APPROVE,
          ]),
        }),
      },
    ];

    const rbacParams = roleConfigBatchExecutionParams(publicClient, rbacDefAddr, roleActions);
    const rbacMetaTxParams = await rbacWriter.createMetaTxParams(
      accountAddress,
      RUNTIME_RBAC_FUNCTION_SELECTORS.ROLE_CONFIG_BATCH_META_SELECTOR,
      TxAction.SIGN_META_REQUEST_AND_APPROVE,
      deadline,
      maxGasPrice,
      ownerAccount.address
    );
    const signedRbacMetaTx = await metaSigner.createSignedMetaTransactionForNew(
      {
        requester: ownerAccount.address,
        target: accountAddress,
        value: 0n,
        gasLimit: 0n,
        operationType: RUNTIME_RBAC_OPERATION_TYPES.ROLE_CONFIG_BATCH,
        executionSelector: RUNTIME_RBAC_FUNCTION_SELECTORS.ROLE_CONFIG_BATCH_EXECUTE_SELECTOR,
        executionParams: rbacParams,
      },
      rbacMetaTxParams,
      ownerAccount.address,
      ownerPk
    );

    const rbacTx = await rbacWriter.roleConfigBatchRequestAndApprove(signedRbacMetaTx, {
      from: broadcasterAccount.address,
      gas: 25_000_000n,
    });
    await rbacWriter.waitForTransactionAndAssertInner(rbacTx);
    console.log(`RuntimeRBAC configured AGENT_ROLE (${agentAccount.address}) & sentinel (${broadcasterAccount.address}) (tx: ${rbacTx.hash})`);
  } else {
    console.log(`RuntimeRBAC AGENT_ROLE already assigned to ${agentAccount.address}.`);
  }

  // 3. Enforce initial Uniswap v4 hook cap (0.01 ETH, 15s cooldown) for BasicAccount
  const hookPolicyTx = await ownerWallet.writeContract({
    address: agentGuardHook,
    abi: HOOK_ABI,
    functionName: "setPolicy",
    args: [accountAddress, parseEther("0.01"), 15n, true],
  });
  await publicClient.waitForTransactionReceipt({ hash: hookPolicyTx });
  console.log(`AgentGuardHook policy enforced for vault ${accountAddress} (tx: ${hookPolicyTx})`);

  // 4. Fund BasicAccount vault with real Sepolia ETH & Circle USDC
  const fundEthTx = await ownerWallet.sendTransaction({
    to: accountAddress,
    value: parseEther("0.03"),
  });
  await publicClient.waitForTransactionReceipt({ hash: fundEthTx });
  console.log(`Funded vault with 0.03 Sepolia ETH (tx: ${fundEthTx})`);

  const ownerUsdc = await publicClient.readContract({
    address: SEPOLIA_TOKENS.USDC.address,
    abi: ERC20_ABI,
    functionName: "balanceOf",
    args: [ownerAccount.address],
  });
  if (ownerUsdc >= parseUnits("2", 6)) {
    const fundUsdcTx = await ownerWallet.writeContract({
      address: SEPOLIA_TOKENS.USDC.address,
      abi: ERC20_ABI,
      functionName: "transfer",
      args: [accountAddress, parseUnits("2", 6)],
    });
    await publicClient.waitForTransactionReceipt({ hash: fundUsdcTx });
    console.log(`Funded vault with 2 Circle Sepolia USDC (tx: ${fundUsdcTx})`);
  }

  fs.writeFileSync(
    deployPath,
    JSON.stringify(
      {
        ...deployments,
        bloxchainAccount: accountAddress,
        ownerAddress: ownerAccount.address,
        agentAddress: agentAccount.address,
        broadcasterAddress: broadcasterAccount.address,
        recoveryAddress,
      },
      null,
      2
    )
  );
  console.log(`Updated ${deployPath}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
