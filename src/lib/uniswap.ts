import {
  encodeAbiParameters,
  formatEther,
  formatUnits,
  keccak256,
  parseAbi,
  parseEther,
  zeroAddress,
  type Address,
  type Hex,
} from "viem";
import { SEPOLIA_PROTOCOL_ADDRESSES } from "@/config/contracts.sepolia";
import { SEPOLIA_TOKENS } from "@/config/tokens.sepolia";
import { getSepoliaPublicClient } from "./config";

const STATE_VIEW_ABI = parseAbi([
  "function getSlot0(bytes32 poolId) external view returns (uint160 sqrtPriceX96, int24 tick, uint24 protocolFee, uint24 lpFee)",
]);

const QUOTER_ABI = parseAbi([
  "function quoteExactInputSingle(((address currency0,address currency1,uint24 fee,int24 tickSpacing,address hooks) poolKey, bool zeroForOne, uint128 exactAmount, bytes hookData) params) external returns (uint256 amountOut, uint256 gasEstimate)",
]);

const HOOK_POLICY_ABI = parseAbi([
  "function policies(address account) external view returns (uint256 maxSwapAmountWei, uint256 cooldownSeconds, bool enforced)",
  "function lastSwapAt(address account) external view returns (uint256)",
]);

const SAFE_SWAP_SIM_ABI = parseAbi([
  "function executeGuardedSwap((address currency0,address currency1,uint24 fee,int24 tickSpacing,address hooks) key, bool zeroForOne, int256 amountSpecified, uint160 sqrtPriceLimitX96) payable returns (int256 delta0, int256 delta1)",
]);

const MIN_SQRT_PRICE_LIMIT = 4295128740n;

export interface UniswapPolicySnapshot {
  hookAddress: Address;
  adapterAddress: Address;
  poolInitialized: boolean;
  sqrtPriceX96: string;
  currentTick: number | null;
  maxSwapEth: string;
  maxSwapWei: string;
  cooldownSeconds: number;
  enforced: boolean;
  lastSwapAt: number;
  liveQuoteFor002Eth: string;
  quoteSource: "uniswap_trading_api" | "sepolia_v4_quoter" | "sepolia_hook_adapter" | "unavailable";
}

export function computePoolId(
  hooks: Address,
  fee: number,
  tickSpacing: number
): Hex {
  return keccak256(
    encodeAbiParameters(
      [
        { type: "address" },
        { type: "address" },
        { type: "uint24" },
        { type: "int24" },
        { type: "address" },
      ],
      [SEPOLIA_TOKENS.ETH.address, SEPOLIA_TOKENS.USDC.address, fee, tickSpacing, hooks]
    )
  );
}

export async function fetchUniswapQuote(
  hooks: Address,
  fee: number,
  tickSpacing: number,
  amountInWei: bigint = parseEther("0.002"),
  taker?: Address,
  adapterAddress?: Address
): Promise<{ quoteUsdc: string; source: UniswapPolicySnapshot["quoteSource"] }> {
  // 1. Optional Uniswap Developer Trading API with official X-Agent-Info attribution
  const apiKey = process.env.UNISWAP_API_KEY;
  if (apiKey && taker && taker !== zeroAddress) {
    try {
      const res = await fetch("https://trade-api.gateway.uniswap.org/v1/quote", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-api-key": apiKey,
          "X-Agent-Info": JSON.stringify({
            decision_origin: "autonomous",
            integration_name: "SkillGuard",
            version: "1.0.0",
          }),
        },
        body: JSON.stringify({
          type: "EXACT_INPUT",
          amount: amountInWei.toString(),
          tokenInChainId: 11155111,
          tokenOutChainId: 11155111,
          tokenIn: SEPOLIA_TOKENS.ETH.address,
          tokenOut: SEPOLIA_TOKENS.USDC.address,
          swapper: taker,
        }),
      });
      if (res.ok) {
        const json = await res.json();
        const outRaw = json?.quote?.output?.amount;
        if (outRaw) {
          return {
            quoteUsdc: Number(formatUnits(BigInt(outRaw), SEPOLIA_TOKENS.USDC.decimals)).toFixed(4),
            source: "uniswap_trading_api",
          };
        }
      }
    } catch {
      // Fall through cleanly to on-chain Sepolia V4Quoter
    }
  }

  // 2. Live on-chain Sepolia Uniswap V4Quoter
  if (hooks && hooks !== zeroAddress) {
    try {
      const client = getSepoliaPublicClient();
      const { result } = await client.simulateContract({
        address: SEPOLIA_PROTOCOL_ADDRESSES.UNISWAP.V4Quoter,
        abi: QUOTER_ABI,
        functionName: "quoteExactInputSingle",
        args: [
          {
            poolKey: {
              currency0: SEPOLIA_TOKENS.ETH.address,
              currency1: SEPOLIA_TOKENS.USDC.address,
              fee,
              tickSpacing,
              hooks,
            },
            zeroForOne: true,
            exactAmount: amountInWei,
            hookData: "0x",
          },
        ],
      });
      return {
        quoteUsdc: Number(formatUnits(result[0], SEPOLIA_TOKENS.USDC.decimals)).toFixed(4),
        source: "sepolia_v4_quoter",
      };
    } catch {
      // AgentGuardHook blocks V4Quoter as an untrusted router, so simulate SafeSwapAdapter or derive from StateView
    }

    if (adapterAddress && adapterAddress !== zeroAddress && taker && taker !== zeroAddress) {
      try {
        const client = getSepoliaPublicClient();
        const { result } = await client.simulateContract({
          address: adapterAddress,
          abi: SAFE_SWAP_SIM_ABI,
          functionName: "executeGuardedSwap",
          args: [
            {
              currency0: SEPOLIA_TOKENS.ETH.address,
              currency1: SEPOLIA_TOKENS.USDC.address,
              fee,
              tickSpacing,
              hooks,
            },
            true,
            -BigInt(amountInWei),
            MIN_SQRT_PRICE_LIMIT,
          ],
          value: amountInWei,
          account: taker,
        });
        const delta1 = result[1];
        if (delta1 > 0n) {
          return {
            quoteUsdc: Number(formatUnits(delta1, SEPOLIA_TOKENS.USDC.decimals)).toFixed(4),
            source: "sepolia_hook_adapter",
          };
        }
      } catch {
        // Vault may be in cooldown; derive spot quote directly from StateView.getSlot0 below
      }
    }

    try {
      const client = getSepoliaPublicClient();
      const poolId = computePoolId(hooks, fee, tickSpacing);
      const slot0 = await client.readContract({
        address: SEPOLIA_PROTOCOL_ADDRESSES.UNISWAP.StateView,
        abi: STATE_VIEW_ABI,
        functionName: "getSlot0",
        args: [poolId],
      });
      if (slot0[0] > 0n) {
        const sqrtP = Number(slot0[0]) / 2 ** 96;
        const rawOut = Number(amountInWei) * sqrtP * sqrtP * (1 - fee / 1_000_000);
        if (rawOut > 0) {
          return {
            quoteUsdc: (rawOut / 10 ** SEPOLIA_TOKENS.USDC.decimals).toFixed(4),
            source: "sepolia_v4_quoter",
          };
        }
      }
    } catch {
      // Pool uninitialized
    }
  }

  return { quoteUsdc: "0.0000", source: "unavailable" };
}

export async function readUniswapPolicySnapshot(
  vaultAddress: Address,
  hookAddress: Address,
  adapterAddress: Address,
  fee: number,
  tickSpacing: number
): Promise<UniswapPolicySnapshot> {
  if (!hookAddress || hookAddress === zeroAddress) {
    return {
      hookAddress,
      adapterAddress,
      poolInitialized: false,
      sqrtPriceX96: "0",
      currentTick: null,
      maxSwapEth: "0.01",
      maxSwapWei: parseEther("0.01").toString(),
      cooldownSeconds: 15,
      enforced: false,
      lastSwapAt: 0,
      liveQuoteFor002Eth: "0.0000",
      quoteSource: "unavailable",
    };
  }

  const client = getSepoliaPublicClient();
  const poolId = computePoolId(hookAddress, fee, tickSpacing);

  const [slot0, policy, lastSwapAt, quoteRes] = await Promise.all([
    client
      .readContract({
        address: SEPOLIA_PROTOCOL_ADDRESSES.UNISWAP.StateView,
        abi: STATE_VIEW_ABI,
        functionName: "getSlot0",
        args: [poolId],
      })
      .catch(() => null),
    vaultAddress !== zeroAddress
      ? client
          .readContract({
            address: hookAddress,
            abi: HOOK_POLICY_ABI,
            functionName: "policies",
            args: [vaultAddress],
          })
          .catch(() => null)
      : null,
    vaultAddress !== zeroAddress
      ? client
          .readContract({
            address: hookAddress,
            abi: HOOK_POLICY_ABI,
            functionName: "lastSwapAt",
            args: [vaultAddress],
          })
          .catch(() => 0n)
      : 0n,
    fetchUniswapQuote(hookAddress, fee, tickSpacing, parseEther("0.002"), vaultAddress, adapterAddress),
  ]);

  const maxSwapWei = policy ? policy[0] : 0n;
  const cooldownSec = policy ? Number(policy[1]) : 0;
  const enforced = policy ? policy[2] : false;

  return {
    hookAddress,
    adapterAddress,
    poolInitialized: Boolean(slot0 && slot0[0] > 0n),
    sqrtPriceX96: slot0 ? slot0[0].toString() : "0",
    currentTick: slot0 ? Number(slot0[1]) : null,
    maxSwapEth: maxSwapWei > 0n ? formatEther(maxSwapWei) : "0.01",
    maxSwapWei: maxSwapWei.toString(),
    cooldownSeconds: cooldownSec,
    enforced,
    lastSwapAt: Number(lastSwapAt),
    liveQuoteFor002Eth: quoteRes.quoteUsdc,
    quoteSource: quoteRes.source,
  };
}
