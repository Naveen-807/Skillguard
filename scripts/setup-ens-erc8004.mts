import "dotenv/config";
import fs from "node:fs";
import path from "node:path";
import { addEnsContracts } from "@ensdomains/ensjs";
import { getChainContractAddress } from "@ensdomains/ensjs/chain";
import { getAvailable, getRegisterPrice } from "@ensdomains/ensjs/public";
import { getNameRegistries } from "@ensdomains/ensjs/public/v2";
import { randomSecret } from "@ensdomains/ensjs/utils";
import {
  RESOLVER_ALL_ROLES,
  dnsEncodeName,
  encodeRoleBitmap,
  registryRoles,
} from "@ensdomains/ensjs/utils/v2";
import { commitName, registerName } from "@ensdomains/ensjs/wallet";
import {
  createSubname,
  deploySubregistry,
  deployVerifiableProxy,
  grantResolverRoles,
  setRecords,
} from "@ensdomains/ensjs/wallet/v2";
import { permissionedResolverInitializeSnippet } from "@ensdomains/ensjs-abi/v2/permissionedResolver";
import {
  createPublicClient,
  createWalletClient,
  decodeEventLog,
  encodeAbiParameters,
  encodeFunctionData,
  erc20Abi,
  http,
  namehash,
  parseAbi,
  zeroAddress,
  type Address,
  type Hex,
} from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { sepolia } from "viem/chains";
import { SEPOLIA_PROTOCOL_ADDRESSES } from "../src/config/contracts.sepolia";
import { SEPOLIA_TOKENS } from "../src/config/tokens.sepolia";

const ERC8004_ABI = parseAbi([
  "function register(string agentURI) external returns (uint256 agentId)",
  "event Registered(uint256 indexed agentId, string agentURI, address indexed owner)",
]);

const MOCK_ENS_USDC_ABI = parseAbi([
  "function mint(address to, uint256 amount) external",
  "function balanceOf(address owner) view returns (uint256)",
]);

const PROXY_DEPLOYED_ABI = parseAbi([
  "event ProxyDeployed(address indexed sender, address indexed proxyAddress, uint256 salt, address implementation)",
]);

const PERMISSIONED_RESOLVER_DATA_ABI = parseAbi([
  "function setData(bytes name, string key, bytes data) external",
  "function multicall(bytes[] data) external returns (bytes[] results)",
]);

function toErc7930Sepolia(addr: Address): Hex {
  const cleanAddr = addr.slice(2).toLowerCase();
  return `0x0001000003aa36a714${cleanAddr}` as Hex;
}

function extractProxyAddress(logs: readonly { data: Hex; topics: readonly Hex[] }[]): Address | undefined {
  for (const log of logs) {
    try {
      const decoded = decodeEventLog({
        abi: PROXY_DEPLOYED_ABI,
        data: log.data,
        topics: log.topics as [Hex, ...Hex[]],
      });
      if (decoded.eventName === "ProxyDeployed") {
        return decoded.args.proxyAddress;
      }
    } catch {
      // Not a ProxyDeployed log
    }
  }
  return undefined;
}

function upsertEnvFile(filePath: string, updates: Record<string, string>) {
  if (!fs.existsSync(filePath)) return;
  let raw = fs.readFileSync(filePath, "utf8");
  for (const [key, value] of Object.entries(updates)) {
    const regex = new RegExp(`^${key}=.*$`, "m");
    if (regex.test(raw)) {
      raw = raw.replace(regex, `${key}=${value}`);
    } else {
      raw = `${raw.trimEnd()}\n${key}=${value}\n`;
    }
  }
  fs.writeFileSync(filePath, raw);
}

async function main() {
  const ownerPk = process.env.OWNER_PRIVATE_KEY as Hex | undefined;
  const agentPk = process.env.AGENT_PRIVATE_KEY as Hex | undefined;
  const broadcasterPk = process.env.BROADCASTER_PRIVATE_KEY as Hex | undefined;
  if (!ownerPk || !agentPk || !broadcasterPk) {
    throw new Error("OWNER_PRIVATE_KEY, AGENT_PRIVATE_KEY, and BROADCASTER_PRIVATE_KEY are required");
  }

  let domain = process.env.NEXT_PUBLIC_ENS_DOMAIN || "skillguard.eth";
  const rpcUrl = process.env.SEPOLIA_RPC_URL || "https://ethereum-sepolia-rpc.publicnode.com";

  const ownerAccount = privateKeyToAccount(ownerPk);
  const agentAccount = privateKeyToAccount(agentPk);
  const broadcasterAccount = privateKeyToAccount(broadcasterPk);
  const ensSepolia = addEnsContracts(sepolia);

  const publicClient = createPublicClient({ chain: ensSepolia, transport: http(rpcUrl) });
  const ownerWallet = createWalletClient({ account: ownerAccount, chain: ensSepolia, transport: http(rpcUrl) });

  const deployPath = path.join(process.cwd(), "src", "config", "deployments.sepolia.json");
  const deployments = fs.existsSync(deployPath) ? JSON.parse(fs.readFileSync(deployPath, "utf8")) : {};
  const vaultAddress = (process.env.NEXT_PUBLIC_BLOXCHAIN_ACCOUNT ||
    deployments.bloxchainAccount ||
    ownerAccount.address) as Address;

  const registryAllRoles = encodeRoleBitmap(
    Object.keys(registryRoles) as (keyof typeof registryRoles)[]
  );

  // 1. Deploy PermissionedResolver if needed
  let resolverAddress = (process.env.NEXT_PUBLIC_ENS_PERMISSIONED_RESOLVER ||
    deployments.ensPermissionedResolver) as Address | undefined;

  if (!resolverAddress) {
    console.log("Deploying ENSv2 PermissionedResolver via VerifiableFactory...");
    const initCallData = encodeFunctionData({
      abi: permissionedResolverInitializeSnippet,
      functionName: "initialize",
      args: [[{ account: ownerAccount.address, roleBitmap: RESOLVER_ALL_ROLES }], []],
    });
    const deployTx = await deployVerifiableProxy(ownerWallet, {
      factoryAddress: SEPOLIA_PROTOCOL_ADDRESSES.ENS.VerifiableFactory,
      implAddress: SEPOLIA_PROTOCOL_ADDRESSES.ENS.PermissionedResolverImpl,
      callData: initCallData,
    });
    const receipt = await publicClient.waitForTransactionReceipt({ hash: deployTx });
    resolverAddress = extractProxyAddress(receipt.logs);
    if (!resolverAddress) throw new Error("Failed to extract PermissionedResolver proxy address");
    console.log(`Deployed PermissionedResolver: ${resolverAddress} (tx: ${deployTx})`);
  }

  // 2. Check or auto-register ENSv2 parent domain on Sepolia
  const envUserReg = (process.env.NEXT_PUBLIC_ENS_USER_REGISTRY || deployments.ensUserRegistry) as
    | Address
    | undefined;
  let parentSubregistry: Address | undefined =
    envUserReg && envUserReg !== zeroAddress ? envUserReg : undefined;

  try {
    const regs = await getNameRegistries(publicClient, { name: domain });
    if (regs?.[0] && regs[0] !== zeroAddress) {
      parentSubregistry = regs[0];
    } else {
      parentSubregistry = undefined;
    }
  } catch {
    parentSubregistry = undefined;
  }

  if (!parentSubregistry) {
    // Find an available .eth label if default is already taken
    let label = domain.replace(/\.eth$/i, "");
    const available = await getAvailable(publicClient, { name: `${label}.eth` }).catch(() => false);
    if (!available) {
      label = `skillguard-${Date.now().toString().slice(-4)}`;
      domain = `${label}.eth`;
    }
    console.log(`Registering ENSv2 domain "${domain}" on Sepolia for ${ownerAccount.address}...`);

    const ensUsdc = getChainContractAddress({ chain: ensSepolia, contract: "usdc" });
    const registrar = getChainContractAddress({ chain: ensSepolia, contract: "ensEthRegistrar" });

    // Deploy UserRegistry subregistry for the new domain
    const userRegTx = await deploySubregistry(ownerWallet, {
      factoryAddress: SEPOLIA_PROTOCOL_ADDRESSES.ENS.VerifiableFactory,
      implAddress: SEPOLIA_PROTOCOL_ADDRESSES.ENS.UserRegistryImpl,
      adminAddress: ownerAccount.address,
      roleBitmap: registryAllRoles,
    });
    const userRegReceipt = await publicClient.waitForTransactionReceipt({ hash: userRegTx });
    parentSubregistry = extractProxyAddress(userRegReceipt.logs);
    if (!parentSubregistry) throw new Error("Failed to deploy UserRegistry proxy");
    console.log(`Deployed UserRegistry for ${domain}: ${parentSubregistry} (tx: ${userRegTx})`);

    // Mint free ENSv2 Sepolia test fee tokens & approve registrar
    const duration = 31536000; // 1 year
    const { base, premium } = await getRegisterPrice(publicClient, {
      label,
      duration: BigInt(duration),
      paymentToken: ensUsdc,
    });
    const price = base + premium + 500_000n;

    const currentBal = await publicClient.readContract({
      address: ensUsdc,
      abi: MOCK_ENS_USDC_ABI,
      functionName: "balanceOf",
      args: [ownerAccount.address],
    });
    if (currentBal < price) {
      const mintTx = await ownerWallet.writeContract({
        address: ensUsdc,
        abi: MOCK_ENS_USDC_ABI,
        functionName: "mint",
        args: [ownerAccount.address, price],
      });
      await publicClient.waitForTransactionReceipt({ hash: mintTx });
      console.log(`Minted ENSv2 Sepolia test fee token (${mintTx})`);
    }

    const secret = randomSecret();
    const commitHash = await commitName(ownerWallet, {
      label,
      owner: ownerAccount.address,
      duration,
      secret,
      subregistryAddress: parentSubregistry,
      resolverAddress,
      paymentToken: ensUsdc,
    });
    await publicClient.waitForTransactionReceipt({ hash: commitHash });
    console.log(`Committed "${domain}" (${commitHash}). Waiting 65s for commitment maturity...`);

    const approveTx = await ownerWallet.writeContract({
      address: ensUsdc,
      abi: erc20Abi,
      functionName: "approve",
      args: [registrar, price],
    });
    await publicClient.waitForTransactionReceipt({ hash: approveTx });

    await new Promise((r) => setTimeout(r, 65_000));

    const regHash = await registerName(ownerWallet, {
      label,
      owner: ownerAccount.address,
      duration,
      secret,
      subregistryAddress: parentSubregistry,
      resolverAddress,
      paymentToken: ensUsdc,
    });
    await publicClient.waitForTransactionReceipt({ hash: regHash });
    console.log(`Registered "${domain}" on Sepolia ENSv2! (tx: ${regHash})`);
  }

  // 3. Register both agents on Sepolia canonical ERC-8004 Identity Registry
  const registerAgentOn8004 = async (
    ensName: string,
    roleLabel: string,
    existingId?: string
  ): Promise<bigint> => {
    if (existingId && BigInt(existingId) > 0n) {
      console.log(`Reusing ERC-8004 registration for ${ensName} -> agentId=${existingId}`);
      return BigInt(existingId);
    }
    const metadata = {
      type: "https://eips.ethereum.org/EIPS/eip-8004#registration-v1",
      name: ensName,
      description: `SkillGuard ${roleLabel} governed by Bloxchain on Sepolia`,
      services: [{ name: "ENS", endpoint: ensName }],
    };
    const uri = `data:application/json;base64,${Buffer.from(JSON.stringify(metadata)).toString("base64")}`;
    const tx = await ownerWallet.writeContract({
      address: SEPOLIA_PROTOCOL_ADDRESSES.ENS.ERC8004IdentityRegistry,
      abi: ERC8004_ABI,
      functionName: "register",
      args: [uri],
    });
    const receipt = await publicClient.waitForTransactionReceipt({ hash: tx });
    let agentId = 0n;
    for (const l of receipt.logs) {
      if (l.address.toLowerCase() !== SEPOLIA_PROTOCOL_ADDRESSES.ENS.ERC8004IdentityRegistry.toLowerCase()) {
        continue;
      }
      try {
        const decoded = decodeEventLog({
          abi: ERC8004_ABI,
          data: l.data,
          topics: l.topics as [Hex, ...Hex[]],
        });
        if (decoded.eventName === "Registered") {
          agentId = decoded.args.agentId;
          break;
        }
      } catch {
        // Skip non-Registered logs (e.g. ERC721 Transfer)
      }
    }
    console.log(`Registered ${ensName} on ERC-8004 -> agentId=${agentId} (tx: ${tx})`);
    return agentId;
  };

  const rebalancerName = `rebalancer.${domain}`;
  const sentinelName = `sentinel.${domain}`;
  const rebalancerId = await registerAgentOn8004(
    rebalancerName,
    "DeFi Rebalancer Agent",
    deployments.rebalancerAgentId
  );
  const sentinelId = await registerAgentOn8004(
    sentinelName,
    "Security Broadcaster & Quarantine Agent",
    deployments.sentinelAgentId
  );

  // 4. Create subnames: rebalancer, sentinel, and skills subregistry
  for (const [label, subOwner] of [
    ["rebalancer", ownerAccount.address],
    ["sentinel", ownerAccount.address],
  ] as const) {
    const tx = await createSubname(ownerWallet, {
      registryAddress: parentSubregistry,
      label,
      owner: subOwner,
      subregistryAddress: "0x0000000000000000000000000000000000000000",
      resolverAddress,
      roleBitmap: registryAllRoles,
    });
    await publicClient.waitForTransactionReceipt({ hash: tx });
    console.log(`Created ENSv2 subname ${label}.${domain} (tx: ${tx})`);
  }

  const skillsSubTx = await deploySubregistry(ownerWallet, {
    factoryAddress: SEPOLIA_PROTOCOL_ADDRESSES.ENS.VerifiableFactory,
    implAddress: SEPOLIA_PROTOCOL_ADDRESSES.ENS.UserRegistryImpl,
    adminAddress: ownerAccount.address,
    roleBitmap: registryAllRoles,
  });
  const skillsSubReceipt = await publicClient.waitForTransactionReceipt({ hash: skillsSubTx });
  const skillsRegistry = extractProxyAddress(skillsSubReceipt.logs);
  console.log(`Deployed skills.${domain} subregistry: ${skillsRegistry} (tx: ${skillsSubTx})`);

  if (skillsRegistry) {
    const attachSkillsTx = await createSubname(ownerWallet, {
      registryAddress: parentSubregistry,
      label: "skills",
      owner: ownerAccount.address,
      subregistryAddress: skillsRegistry,
      resolverAddress,
      roleBitmap: registryAllRoles,
    });
    await publicClient.waitForTransactionReceipt({ hash: attachSkillsTx });

    for (const skillLabel of [
      "uniswap-rebalancer",
      "alpha-scraper",
      "yield-booster",
      "treasury-policy",
    ]) {
      const sTx = await createSubname(ownerWallet, {
        registryAddress: skillsRegistry,
        label: skillLabel,
        owner: ownerAccount.address,
        subregistryAddress: "0x0000000000000000000000000000000000000000",
        resolverAddress,
        roleBitmap: registryAllRoles,
      });
      await publicClient.waitForTransactionReceipt({ hash: sTx });

      const recTx = await setRecords(ownerWallet, {
        name: `${skillLabel}.skills.${domain}`,
        resolverAddress,
        texts: [
          { key: "skill-trust", value: "VERIFIED" },
          { key: "last-incident-tx", value: "none" },
        ],
      });
      await publicClient.waitForTransactionReceipt({ hash: recTx });
      console.log(`Configured skill subname ${skillLabel}.skills.${domain} = VERIFIED`);
    }
  }

  // 5. Write ENSIP-25, ENSIP-26, ENSIP-28, and ENSIP-31 records
  const erc7930Registry = toErc7930Sepolia(SEPOLIA_PROTOCOL_ADDRESSES.ENS.ERC8004IdentityRegistry);
  const rebalancerNode = namehash(rebalancerName);
  const expiresAt = BigInt(Math.floor(Date.now() / 1000) + 365 * 86400);

  const consentSignature = await ownerWallet.signTypedData({
    domain: {
      name: "ENS Name Owned Accounts",
      version: "1",
      chainId: 11155111,
    },
    types: {
      Consent: [
        { name: "node", type: "bytes32" },
        { name: "accountChainId", type: "uint256" },
        { name: "account", type: "address" },
        { name: "expiresAt", type: "uint256" },
      ],
    },
    primaryType: "Consent",
    message: {
      node: rebalancerNode,
      accountChainId: 11155111n,
      account: vaultAddress,
      expiresAt,
    },
  });

  const accountsEncoded = encodeAbiParameters([{ type: "address[]" }], [[vaultAddress]]);
  const consentEncoded = encodeAbiParameters(
    [{ type: "uint256" }, { type: "bytes" }],
    [expiresAt, consentSignature]
  );
  const paymentPrefBytes = (`0x${toErc7930Sepolia(SEPOLIA_TOKENS.USDC.address).slice(2)}` +
    `0001000003aa36a700`) as Hex;

  const setRebalancerTx = await setRecords(ownerWallet, {
    name: rebalancerName,
    resolverAddress,
    coins: [{ coin: "ETH", value: agentAccount.address }],
    texts: [
      { key: "alias", value: "SkillGuard Rebalancer" },
      {
        key: "description",
        value: "Autonomous Uniswap v4 rebalancing agent sandboxed by Particle CS Bloxchain.",
      },
      { key: "agent-context", value: "Bounded Sepolia ETH/USDC rebalancing via SafeSwapAdapter." },
      { key: "agent-endpoint[mcp]", value: "https://skillguard.eth.limo/mcp/rebalancer" },
      { key: `agent-registration[${erc7930Registry}][${rebalancerId.toString()}]`, value: "1" },
      { key: "agent-status", value: "ACTIVE" },
    ],
  });
  await publicClient.waitForTransactionReceipt({ hash: setRebalancerTx });

  const dnsRebalancerName = dnsEncodeName(rebalancerName);
  const setDataTx = await ownerWallet.writeContract({
    address: resolverAddress,
    abi: PERMISSIONED_RESOLVER_DATA_ABI,
    functionName: "multicall",
    args: [
      [
        encodeFunctionData({
          abi: PERMISSIONED_RESOLVER_DATA_ABI,
          functionName: "setData",
          args: [dnsRebalancerName, "accounts[11155111]", accountsEncoded],
        }),
        encodeFunctionData({
          abi: PERMISSIONED_RESOLVER_DATA_ABI,
          functionName: "setData",
          args: [
            dnsRebalancerName,
            `accounts[11155111][${vaultAddress.toLowerCase()}]`,
            consentEncoded,
          ],
        }),
        encodeFunctionData({
          abi: PERMISSIONED_RESOLVER_DATA_ABI,
          functionName: "setData",
          args: [dnsRebalancerName, "payment-preference", paymentPrefBytes],
        }),
      ],
    ],
  });
  await publicClient.waitForTransactionReceipt({ hash: setDataTx });

  const setSentinelTx = await setRecords(ownerWallet, {
    name: sentinelName,
    resolverAddress,
    coins: [{ coin: "ETH", value: broadcasterAccount.address }],
    texts: [
      { key: "alias", value: "SkillGuard Sentinel" },
      {
        key: "description",
        value: "Autonomous Bloxchain Broadcaster & ENSv2 Skill Quarantine Auditor.",
      },
      { key: "agent-context", value: "Verifies intents, broadcasts meta-txs, and quarantines poisoned skills." },
      { key: "agent-endpoint[mcp]", value: "https://skillguard.eth.limo/mcp/sentinel" },
      { key: `agent-registration[${erc7930Registry}][${sentinelId.toString()}]`, value: "1" },
      { key: "agent-status", value: "WATCHING" },
    ],
  });
  await publicClient.waitForTransactionReceipt({ hash: setSentinelTx });

  // 6. ENSv2 EAC key-splitting
  await publicClient.waitForTransactionReceipt({
    hash: await grantResolverRoles(ownerWallet, {
      resolverAddress,
      targetAccount: agentAccount.address,
      scope: "setter",
      setter: { kind: "text", key: "agent-status" },
    }),
  });
  await publicClient.waitForTransactionReceipt({
    hash: await grantResolverRoles(ownerWallet, {
      resolverAddress,
      targetAccount: broadcasterAccount.address,
      scope: "setter",
      setter: { kind: "text", key: "skill-trust" },
    }),
  });
  await publicClient.waitForTransactionReceipt({
    hash: await grantResolverRoles(ownerWallet, {
      resolverAddress,
      targetAccount: broadcasterAccount.address,
      scope: "setter",
      setter: { kind: "text", key: "last-incident-tx" },
    }),
  });
  console.log("ENSv2 EAC key-splitting granted: rebalancer->agent-status, sentinel->skill-trust & last-incident-tx");

  const updatedManifest = {
    ...deployments,
    ensDomain: domain,
    ensUserRegistry: parentSubregistry,
    ensSkillsRegistry: skillsRegistry,
    ensPermissionedResolver: resolverAddress,
    rebalancerAgentId: rebalancerId.toString(),
    sentinelAgentId: sentinelId.toString(),
  };
  fs.writeFileSync(deployPath, JSON.stringify(updatedManifest, null, 2));

  const envUpdates: Record<string, string> = {
    NEXT_PUBLIC_ENS_DOMAIN: domain,
    NEXT_PUBLIC_AGENT_ENS_NAME: rebalancerName,
    NEXT_PUBLIC_SENTINEL_ENS_NAME: sentinelName,
    NEXT_PUBLIC_ENS_USER_REGISTRY: parentSubregistry,
    NEXT_PUBLIC_ENS_PERMISSIONED_RESOLVER: resolverAddress,
    NEXT_PUBLIC_ERC8004_AGENT_ID: rebalancerId.toString(),
    NEXT_PUBLIC_ERC8004_SENTINEL_ID: sentinelId.toString(),
    ...(deployments.bloxchainAccount ? { NEXT_PUBLIC_BLOXCHAIN_ACCOUNT: deployments.bloxchainAccount } : {}),
    ...(deployments.safeSwapAdapter ? { NEXT_PUBLIC_SAFE_SWAP_ADAPTER: deployments.safeSwapAdapter } : {}),
    ...(deployments.agentGuardHook ? { NEXT_PUBLIC_AGENT_GUARD_HOOK: deployments.agentGuardHook } : {}),
  };
  upsertEnvFile(path.join(process.cwd(), ".env.local"), envUpdates);
  upsertEnvFile(path.join(process.cwd(), ".env"), envUpdates);
  console.log(`Updated ${deployPath}, .env.local, and .env`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
