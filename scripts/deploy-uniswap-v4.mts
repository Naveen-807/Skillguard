import "dotenv/config";
import fs from "node:fs";
import path from "node:path";
import {
  concat,
  createPublicClient,
  createWalletClient,
  encodeDeployData,
  getContractAddress,
  http,
  keccak256,
  pad,
  parseAbi,
  parseEther,
  parseUnits,
  toHex,
  type Address,
  type Hex,
} from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { sepolia } from "viem/chains";
import { SEPOLIA_PROTOCOL_ADDRESSES } from "../src/config/contracts.sepolia";
import { SEPOLIA_TOKENS } from "../src/config/tokens.sepolia";

const BEFORE_SWAP_FLAG = 0x0080n;
const ALL_HOOK_MASK = 0x3fffn;

// Pool initialized near ~2,500 USDC per ETH: sqrt((2500 * 1e6) / 1e18) * 2^96 (tick ~ -198080)
const SQRT_PRICE_2500_USDC_PER_ETH = 3961408125713216879677197n;
const POOL_FEE = 500;
const TICK_SPACING = 10;

const POOL_MANAGER_ABI = parseAbi([
  "function initialize((address currency0,address currency1,uint24 fee,int24 tickSpacing,address hooks) key, uint160 sqrtPriceX96) external returns (int24 tick)",
]);

const STATE_VIEW_ABI = parseAbi([
  "function getSlot0(bytes32 poolId) external view returns (uint160 sqrtPriceX96, int24 tick, uint24 protocolFee, uint24 lpFee)",
]);

const MODIFY_LIQUIDITY_ABI = parseAbi([
  "function modifyLiquidity((address currency0,address currency1,uint24 fee,int24 tickSpacing,address hooks) key, (int24 tickLower,int24 tickUpper,int256 liquidityDelta,bytes32 salt) params, bytes hookData) external payable returns (int256 delta)",
]);

const ERC20_ABI = parseAbi([
  "function balanceOf(address owner) view returns (uint256)",
  "function allowance(address owner, address spender) view returns (uint256)",
  "function approve(address spender, uint256 amount) returns (bool)",
]);

function readHardhatArtifact(contractName: string) {
  const artifactPath = path.join(
    process.cwd(),
    "artifacts",
    "contracts",
    `${contractName}.sol`,
    `${contractName}.json`
  );
  return JSON.parse(fs.readFileSync(artifactPath, "utf8"));
}

function mineCreate2Salt(factory: Address, initCode: Hex): { salt: Hex; address: Address } {
  const bytecodeHash = keccak256(initCode);
  for (let i = 0n; i < 500_000n; i++) {
    const salt = pad(toHex(i), { size: 32 });
    const addr = getContractAddress({
      from: factory,
      salt,
      bytecodeHash,
      opcode: "CREATE2",
    });
    if ((BigInt(addr) & ALL_HOOK_MASK) === BEFORE_SWAP_FLAG) {
      return { salt, address: addr };
    }
  }
  throw new Error("Failed to mine BEFORE_SWAP_FLAG hook salt");
}

async function main() {
  const ownerPk = process.env.OWNER_PRIVATE_KEY as Hex | undefined;
  if (!ownerPk) throw new Error("OWNER_PRIVATE_KEY is required in .env");

  const rpcUrl = process.env.SEPOLIA_RPC_URL || "https://ethereum-sepolia-rpc.publicnode.com";
  const account = privateKeyToAccount(ownerPk);
  const publicClient = createPublicClient({ chain: sepolia, transport: http(rpcUrl) });
  const walletClient = createWalletClient({ account, chain: sepolia, transport: http(rpcUrl) });

  console.log(`Deployer/Owner: ${account.address}`);
  const ethBal = await publicClient.getBalance({ address: account.address });
  console.log(`Sepolia ETH balance: ${Number(ethBal) / 1e18} ETH`);

  // Load existing manifest so partial runs are idempotent
  const outPath = path.join(process.cwd(), "src", "config", "deployments.sepolia.json");
  const existing = fs.existsSync(outPath) ? JSON.parse(fs.readFileSync(outPath, "utf8")) : {};

  // 1. Deploy SafeSwapAdapter (if not already deployed)
  const adapterArtifact = readHardhatArtifact("SafeSwapAdapter");
  let safeSwapAdapter: Address | undefined = existing.safeSwapAdapter;
  const adapterCode = safeSwapAdapter ? await publicClient.getCode({ address: safeSwapAdapter }) : undefined;
  if (!safeSwapAdapter || !adapterCode || adapterCode === "0x") {
    const adapterHash = await walletClient.deployContract({
      abi: adapterArtifact.abi,
      bytecode: adapterArtifact.bytecode as Hex,
      args: [SEPOLIA_PROTOCOL_ADDRESSES.UNISWAP.PoolManager, account.address],
    });
    const adapterReceipt = await publicClient.waitForTransactionReceipt({ hash: adapterHash });
    safeSwapAdapter = adapterReceipt.contractAddress!;
    console.log(`SafeSwapAdapter deployed: ${safeSwapAdapter} (tx: ${adapterHash})`);
  } else {
    console.log(`Reusing deployed SafeSwapAdapter: ${safeSwapAdapter}`);
  }

  // 2. Mine salt & deploy AgentGuardHook via Sepolia CREATE2 Deterministic Proxy
  const hookArtifact = readHardhatArtifact("AgentGuardHook");
  const hookInitCode = encodeDeployData({
    abi: hookArtifact.abi,
    bytecode: hookArtifact.bytecode as Hex,
    args: [SEPOLIA_PROTOCOL_ADDRESSES.UNISWAP.PoolManager, account.address],
  });
  const { salt, address: agentGuardHook } = mineCreate2Salt(
    SEPOLIA_PROTOCOL_ADDRESSES.CREATE2_DEPLOYER,
    hookInitCode
  );
  console.log(`Mined AgentGuardHook address: ${agentGuardHook} (salt: ${salt})`);

  const existingCode = await publicClient.getCode({ address: agentGuardHook });
  if (!existingCode || existingCode === "0x") {
    const hookDeployHash = await walletClient.sendTransaction({
      to: SEPOLIA_PROTOCOL_ADDRESSES.CREATE2_DEPLOYER,
      data: concat([salt, hookInitCode]),
    });
    await publicClient.waitForTransactionReceipt({ hash: hookDeployHash });
    console.log(`AgentGuardHook deployed (tx: ${hookDeployHash})`);
  } else {
    console.log("AgentGuardHook already deployed at mined address.");
  }

  // 3. Trust SafeSwapAdapter on AgentGuardHook (if not already trusted)
  const alreadyTrusted = await publicClient.readContract({
    address: agentGuardHook,
    abi: hookArtifact.abi,
    functionName: "trustedRouters",
    args: [safeSwapAdapter],
  });
  if (!alreadyTrusted) {
    const trustHash = await walletClient.writeContract({
      address: agentGuardHook,
      abi: hookArtifact.abi,
      functionName: "setTrustedRouter",
      args: [safeSwapAdapter, true],
    });
    await publicClient.waitForTransactionReceipt({ hash: trustHash });
    console.log(`Trusted router configured (tx: ${trustHash})`);
  } else {
    console.log("SafeSwapAdapter already trusted on AgentGuardHook.");
  }

  // 4. Initialize ETH / Circle USDC v4 pool (if not already initialized)
  const poolKey = {
    currency0: SEPOLIA_TOKENS.ETH.address,
    currency1: SEPOLIA_TOKENS.USDC.address,
    fee: POOL_FEE,
    tickSpacing: TICK_SPACING,
    hooks: agentGuardHook,
  };

  const { encodeAbiParameters } = await import("viem");
  const poolId = keccak256(
    encodeAbiParameters(
      [
        { type: "address" },
        { type: "address" },
        { type: "uint24" },
        { type: "int24" },
        { type: "address" },
      ],
      [poolKey.currency0, poolKey.currency1, poolKey.fee, poolKey.tickSpacing, poolKey.hooks]
    )
  );
  const slot0 = await publicClient.readContract({
    address: SEPOLIA_PROTOCOL_ADDRESSES.UNISWAP.StateView,
    abi: STATE_VIEW_ABI,
    functionName: "getSlot0",
    args: [poolId],
  });
  if (slot0[0] === 0n) {
    const initHash = await walletClient.writeContract({
      address: SEPOLIA_PROTOCOL_ADDRESSES.UNISWAP.PoolManager,
      abi: POOL_MANAGER_ABI,
      functionName: "initialize",
      args: [poolKey, SQRT_PRICE_2500_USDC_PER_ETH],
    });
    await publicClient.waitForTransactionReceipt({ hash: initHash });
    console.log(`Uniswap v4 ETH/USDC pool initialized (tx: ${initHash})`);
  } else {
    console.log(`Uniswap v4 ETH/USDC pool already initialized (sqrtPriceX96: ${slot0[0]})`);
  }

  // Persist manifest right after pool initialization so addresses are never lost
  fs.writeFileSync(
    outPath,
    JSON.stringify(
      {
        ...existing,
        chainId: 11155111,
        safeSwapAdapter,
        agentGuardHook,
        poolKey,
        stateViewAddress: SEPOLIA_PROTOCOL_ADDRESSES.UNISWAP.StateView,
      },
      null,
      2
    )
  );
  console.log(`Saved deployment addresses to ${outPath}`);

  // 5. Seed real Sepolia ETH + Circle USDC liquidity if deployer holds USDC
  const usdcBalance = await publicClient.readContract({
    address: SEPOLIA_TOKENS.USDC.address,
    abi: ERC20_ABI,
    functionName: "balanceOf",
    args: [account.address],
  });
  console.log(`Deployer Circle USDC balance: ${Number(usdcBalance) / 1e6} USDC`);

  if (usdcBalance >= parseUnits("5", 6)) {
    const currentAllowance = await publicClient.readContract({
      address: SEPOLIA_TOKENS.USDC.address,
      abi: ERC20_ABI,
      functionName: "allowance",
      args: [account.address, SEPOLIA_PROTOCOL_ADDRESSES.UNISWAP.PoolModifyLiquidityTest],
    });
    if (currentAllowance < parseUnits("50", 6)) {
      const approveHash = await walletClient.writeContract({
        address: SEPOLIA_TOKENS.USDC.address,
        abi: ERC20_ABI,
        functionName: "approve",
        args: [SEPOLIA_PROTOCOL_ADDRESSES.UNISWAP.PoolModifyLiquidityTest, parseUnits("100", 6)],
      });
      await publicClient.waitForTransactionReceipt({ hash: approveHash });
      console.log(`Approved PoolModifyLiquidityTest for USDC (tx: ${approveHash})`);
      // Wait for load-balanced RPC state propagation before modifyLiquidity simulation
      for (let i = 0; i < 10; i++) {
        const syncedAllowance = await publicClient.readContract({
          address: SEPOLIA_TOKENS.USDC.address,
          abi: ERC20_ABI,
          functionName: "allowance",
          args: [account.address, SEPOLIA_PROTOCOL_ADDRESSES.UNISWAP.PoolModifyLiquidityTest],
        });
        if (syncedAllowance >= parseUnits("50", 6)) break;
        await new Promise((r) => setTimeout(r, 1500));
      }
    }

    // L = 400_000_000_000 over [-220000, -176000] consumes ~0.00534 ETH + ~13.32 USDC
    const liqHash = await walletClient.writeContract({
      address: SEPOLIA_PROTOCOL_ADDRESSES.UNISWAP.PoolModifyLiquidityTest,
      abi: MODIFY_LIQUIDITY_ABI,
      functionName: "modifyLiquidity",
      args: [
        poolKey,
        {
          tickLower: -220000,
          tickUpper: -176000,
          liquidityDelta: 400_000_000_000n,
          salt: pad("0x00", { size: 32 }),
        },
        "0x",
      ],
      value: parseEther("0.006"),
      gas: 1_200_000n,
    });
    const liqReceipt = await publicClient.waitForTransactionReceipt({ hash: liqHash });
    if (liqReceipt.status !== "success") {
      throw new Error(`modifyLiquidity reverted on-chain (tx: ${liqHash})`);
    }
    console.log(`Seeded real Sepolia ETH/USDC liquidity (tx: ${liqHash})`);
  } else {
    console.warn(
      "Skipping liquidity seed: deployer has < 5 Circle Sepolia USDC. Claim free USDC at https://faucet.circle.com and re-run."
    );
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
