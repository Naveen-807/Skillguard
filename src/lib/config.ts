import fs from "node:fs";
import path from "node:path";
import { addEnsContracts } from "@ensdomains/ensjs";
import { createPublicClient, formatEther, formatUnits, http, parseAbi, zeroAddress, type Address } from "viem";
import { sepolia } from "viem/chains";
import { SEPOLIA_TOKENS } from "@/config/tokens.sepolia";

export interface SkillGuardRuntimeConfig {
  rpcUrl: string;
  ensDomain: string;
  agentEnsName: string;
  sentinelEnsName: string;
  bloxchainAccount: Address;
  safeSwapAdapter: Address;
  agentGuardHook: Address;
  ensPermissionedResolver: Address;
  ensUserRegistry: Address;
  ensSkillsRegistry: Address;
  attackerAddress: Address;
  poolFee: number;
  poolTickSpacing: number;
}

const ERC20_BALANCE_ABI = parseAbi([
  "function balanceOf(address owner) view returns (uint256)",
]);

export function loadDeploymentsManifest(): Record<string, unknown> {
  const filePath = path.join(process.cwd(), "src", "config", "deployments.sepolia.json");
  if (!fs.existsSync(filePath)) return {};
  try {
    return JSON.parse(fs.readFileSync(filePath, "utf8")) as Record<string, unknown>;
  } catch {
    return {};
  }
}

export function getRuntimeConfig(ensOverride?: string): SkillGuardRuntimeConfig {
  const manifest = loadDeploymentsManifest();
  const ensDomain =
    (ensOverride && ensOverride.includes(".")
      ? ensOverride.split(".").slice(-2).join(".")
      : undefined) ||
    process.env.NEXT_PUBLIC_ENS_DOMAIN ||
    (manifest.ensDomain as string | undefined) ||
    "skillguard.eth";

  const agentEnsName =
    ensOverride ||
    process.env.NEXT_PUBLIC_AGENT_ENS_NAME ||
    `rebalancer.${ensDomain}`;

  const sentinelEnsName =
    process.env.NEXT_PUBLIC_SENTINEL_ENS_NAME || `sentinel.${ensDomain}`;

  const poolKey = (manifest.poolKey as { fee?: number; tickSpacing?: number } | undefined) || {};

  return {
    rpcUrl:
      process.env.SEPOLIA_RPC_URL ||
      process.env.NEXT_PUBLIC_SEPOLIA_RPC_URL ||
      "https://ethereum-sepolia-rpc.publicnode.com",
    ensDomain,
    agentEnsName,
    sentinelEnsName,
    bloxchainAccount: ((process.env.NEXT_PUBLIC_BLOXCHAIN_ACCOUNT ||
      manifest.bloxchainAccount ||
      zeroAddress) as Address),
    safeSwapAdapter: ((process.env.NEXT_PUBLIC_SAFE_SWAP_ADAPTER ||
      manifest.safeSwapAdapter ||
      zeroAddress) as Address),
    agentGuardHook: ((process.env.NEXT_PUBLIC_AGENT_GUARD_HOOK ||
      manifest.agentGuardHook ||
      zeroAddress) as Address),
    ensPermissionedResolver: ((process.env.NEXT_PUBLIC_ENS_PERMISSIONED_RESOLVER ||
      manifest.ensPermissionedResolver ||
      zeroAddress) as Address),
    ensUserRegistry: ((process.env.NEXT_PUBLIC_ENS_USER_REGISTRY ||
      manifest.ensUserRegistry ||
      zeroAddress) as Address),
    ensSkillsRegistry: ((process.env.NEXT_PUBLIC_ENS_SKILLS_REGISTRY ||
      manifest.ensSkillsRegistry ||
      zeroAddress) as Address),
    attackerAddress: ((process.env.NEXT_PUBLIC_ATTACKER_ADDRESS ||
      "0x000000000000000000000000000000000000bAd1") as Address),
    poolFee: process.env.NEXT_PUBLIC_POOL_FEE
      ? Number(process.env.NEXT_PUBLIC_POOL_FEE)
      : (poolKey.fee ?? 500),
    poolTickSpacing: process.env.NEXT_PUBLIC_POOL_TICK_SPACING
      ? Number(process.env.NEXT_PUBLIC_POOL_TICK_SPACING)
      : (poolKey.tickSpacing ?? 10),
  };
}

export function getSepoliaPublicClient(rpcUrl?: string) {
  const url =
    rpcUrl ||
    process.env.SEPOLIA_RPC_URL ||
    process.env.NEXT_PUBLIC_SEPOLIA_RPC_URL ||
    "https://ethereum-sepolia-rpc.publicnode.com";
  return createPublicClient({
    chain: addEnsContracts(sepolia),
    transport: http(url),
  });
}

export interface WalletSnapshot {
  ethWei: string;
  ethFormatted: string;
  usdcRaw: string;
  usdcFormatted: string;
}

export async function readAddressBalances(
  address: Address,
  rpcUrl?: string
): Promise<WalletSnapshot> {
  if (!address || address === zeroAddress) {
    return { ethWei: "0", ethFormatted: "0.0000", usdcRaw: "0", usdcFormatted: "0.00" };
  }
  const client = getSepoliaPublicClient(rpcUrl);
  const [ethWei, usdcRaw] = await Promise.all([
    client.getBalance({ address }),
    client
      .readContract({
        address: SEPOLIA_TOKENS.USDC.address,
        abi: ERC20_BALANCE_ABI,
        functionName: "balanceOf",
        args: [address],
      })
      .catch(() => 0n),
  ]);

  return {
    ethWei: ethWei.toString(),
    ethFormatted: Number(formatEther(ethWei)).toFixed(4),
    usdcRaw: usdcRaw.toString(),
    usdcFormatted: Number(formatUnits(usdcRaw, SEPOLIA_TOKENS.USDC.decimals)).toFixed(2),
  };
}
