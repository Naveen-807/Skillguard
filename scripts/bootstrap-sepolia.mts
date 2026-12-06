import fs from "node:fs";
import path from "node:path";
import { getNameRegistries } from "@ensdomains/ensjs/public/v2";
import { addEnsContracts } from "@ensdomains/ensjs";
import {
  createPublicClient,
  createWalletClient,
  formatEther,
  formatUnits,
  http,
  parseAbi,
  parseEther,
  type Hex,
} from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { sepolia } from "viem/chains";
import { SEPOLIA_TOKENS } from "../src/config/tokens.sepolia";

const ERC20_ABI = parseAbi(["function balanceOf(address owner) view returns (uint256)"]);

function readEnvFile(filePath: string): Map<string, string> {
  const map = new Map<string, string>();
  if (!fs.existsSync(filePath)) return map;
  for (const line of fs.readFileSync(filePath, "utf8").split("\n")) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const eq = trimmed.indexOf("=");
    if (eq > 0) {
      map.set(trimmed.slice(0, eq).trim(), trimmed.slice(eq + 1).trim());
    }
  }
  return map;
}

function upsertEnvKey(raw: string, key: string, value: string): string {
  const regex = new RegExp(`^${key}=.*$`, "m");
  if (regex.test(raw)) {
    return raw.replace(regex, `${key}=${value}`);
  }
  return `${raw.trimEnd()}\n${key}=${value}\n`;
}

async function main() {
  const root = process.cwd();
  const envLocalPath = path.join(root, ".env.local");
  const envPath = path.join(root, ".env");

  if (!fs.existsSync(envLocalPath)) {
    fs.copyFileSync(path.join(root, ".env.example"), envLocalPath);
  }

  let rawEnv = fs.readFileSync(envLocalPath, "utf8");
  const envMap = readEnvFile(envLocalPath);

  const ownerPk = envMap.get("OWNER_PRIVATE_KEY") as Hex | undefined;
  if (!ownerPk || !/^0x[0-9a-fA-F]{64}$/.test(ownerPk)) {
    throw new Error("Set a valid OWNER_PRIVATE_KEY (0x + 64 hex chars) in .env.local first.");
  }

  const hasLlm =
    Boolean(envMap.get("GEMINI_API_KEY")) ||
    Boolean(envMap.get("OPENAI_API_KEY")) ||
    Boolean(envMap.get("ANTHROPIC_API_KEY"));
  if (!hasLlm) {
    throw new Error("Set GEMINI_API_KEY, OPENAI_API_KEY, or ANTHROPIC_API_KEY in .env.local first.");
  }

  const domain = envMap.get("NEXT_PUBLIC_ENS_DOMAIN") || "skillguard.eth";
  const rpcUrl = envMap.get("SEPOLIA_RPC_URL") || "https://ethereum-sepolia-rpc.publicnode.com";

  // Auto-generate AGENT_PRIVATE_KEY and BROADCASTER_PRIVATE_KEY if missing
  let agentPk = envMap.get("AGENT_PRIVATE_KEY") as Hex | undefined;
  if (!agentPk || !/^0x[0-9a-fA-F]{64}$/.test(agentPk)) {
    agentPk = generatePrivateKey();
    rawEnv = upsertEnvKey(rawEnv, "AGENT_PRIVATE_KEY", agentPk);
    console.log("Generated fresh AGENT_PRIVATE_KEY in .env.local");
  }

  let broadcasterPk = envMap.get("BROADCASTER_PRIVATE_KEY") as Hex | undefined;
  if (!broadcasterPk || !/^0x[0-9a-fA-F]{64}$/.test(broadcasterPk)) {
    broadcasterPk = generatePrivateKey();
    rawEnv = upsertEnvKey(rawEnv, "BROADCASTER_PRIVATE_KEY", broadcasterPk);
    console.log("Generated fresh BROADCASTER_PRIVATE_KEY in .env.local");
  }

  rawEnv = upsertEnvKey(rawEnv, "NEXT_PUBLIC_AGENT_ENS_NAME", `rebalancer.${domain}`);
  rawEnv = upsertEnvKey(rawEnv, "NEXT_PUBLIC_SENTINEL_ENS_NAME", `sentinel.${domain}`);

  fs.writeFileSync(envLocalPath, rawEnv);
  fs.writeFileSync(envPath, rawEnv);

  const ownerAcc = privateKeyToAccount(ownerPk);
  const agentAcc = privateKeyToAccount(agentPk);
  const broadcasterAcc = privateKeyToAccount(broadcasterPk);

  const ensSepolia = addEnsContracts(sepolia);
  const publicClient = createPublicClient({ chain: ensSepolia, transport: http(rpcUrl) });
  const ownerWallet = createWalletClient({ account: ownerAcc, chain: ensSepolia, transport: http(rpcUrl) });

  const [ownerEth, ownerUsdc, agentEth, broadcasterEth] = await Promise.all([
    publicClient.getBalance({ address: ownerAcc.address }),
    publicClient.readContract({
      address: SEPOLIA_TOKENS.USDC.address,
      abi: ERC20_ABI,
      functionName: "balanceOf",
      args: [ownerAcc.address],
    }),
    publicClient.getBalance({ address: agentAcc.address }),
    publicClient.getBalance({ address: broadcasterAcc.address }),
  ]);

  console.log(`Owner Address:       ${ownerAcc.address}`);
  console.log(`  Sepolia ETH:       ${formatEther(ownerEth)} ETH`);
  console.log(`  Circle USDC:       ${formatUnits(ownerUsdc, 6)} USDC`);
  console.log(`Agent Address:       ${agentAcc.address} (${formatEther(agentEth)} ETH)`);
  console.log(`Broadcaster Address: ${broadcasterAcc.address} (${formatEther(broadcasterEth)} ETH)`);

  if (ownerEth < parseEther("0.22")) {
    throw new Error(
      `Owner needs at least 0.22 Sepolia ETH (currently ${formatEther(ownerEth)} ETH). Top up from a Sepolia faucet first.`
    );
  }

  if (ownerUsdc < 2_000_000n) {
    console.warn(
      `Warning: Owner has ${formatUnits(ownerUsdc, 6)} Circle Sepolia USDC (< 2 USDC). Claim free Sepolia USDC at https://faucet.circle.com so the ETH/USDC pool and vault can be seeded.`
    );
  }

  // Verify ENSv2 domain exists on Sepolia before running setup scripts
  const regs = await getNameRegistries(publicClient, { name: domain }).catch(() => null);
  if (!regs?.[0]) {
    throw new Error(
      `ENSv2 domain "${domain}" is not registered on Sepolia yet. Register it at https://app.ens.domains (Sepolia) with owner ${ownerAcc.address}, then re-run.`
    );
  }
  console.log(`ENSv2 Domain "${domain}" verified (subregistry: ${regs[0]})`);

  // Fund Agent & Broadcaster gas wallets if needed
  if (agentEth < parseEther("0.015")) {
    const tx = await ownerWallet.sendTransaction({
      to: agentAcc.address,
      value: parseEther("0.025"),
    });
    await publicClient.waitForTransactionReceipt({ hash: tx });
    console.log(`Funded Agent Hot Key with 0.025 Sepolia ETH (tx: ${tx})`);
  }

  if (broadcasterEth < parseEther("0.025")) {
    const tx = await ownerWallet.sendTransaction({
      to: broadcasterAcc.address,
      value: parseEther("0.04"),
    });
    await publicClient.waitForTransactionReceipt({ hash: tx });
    console.log(`Funded Sentinel Broadcaster with 0.04 Sepolia ETH (tx: ${tx})`);
  }

  console.log("\nBootstrap pre-checks & gas funding complete! Ready for:");
  console.log("  npm run deploy:v4 && npm run setup:bloxchain && npm run setup:ens");
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
