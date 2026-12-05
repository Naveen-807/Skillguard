import "dotenv/config";
import fs from "node:fs";
import path from "node:path";
import { addEnsContracts } from "@ensdomains/ensjs";
import { getNameRegistries } from "@ensdomains/ensjs/public/v2";
import {
  createSubname,
  deploySubregistry,
  grantResolverRoles,
  setRecords,
} from "@ensdomains/ensjs/wallet/v2";
import { dnsEncodeName } from "@ensdomains/ensjs/utils/v2";
import {
  createPublicClient,
  createWalletClient,
  encodeAbiParameters,
  encodeFunctionData,
  http,
  namehash,
  parseAbi,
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

const VERIFIABLE_FACTORY_ABI = parseAbi([
  "function deployProxy(address implementation, uint256 salt, bytes data) external returns (address)",
]);

const PERMISSIONED_RESOLVER_DATA_ABI = parseAbi([
  "function setData(bytes name, string key, bytes data) external",
  "function multicall(bytes[] data) external returns (bytes[] results)",
]);

/**
 * Encodes an Ethereum Sepolia address as an ERC-7930 Interoperable Address (v1).
 * Header: 0x0001 (version=1) 0000 (eip155) 03 (chainRefLen=3 for 11155111=0xaa36a7) 14 (addrLen=20)
 */
function toErc7930Sepolia(addr: Address): Hex {
  const cleanAddr = addr.slice(2).toLowerCase();
  return `0x0001000003aa36a714${cleanAddr}` as Hex;
}

async function main() {
  const ownerPk = process.env.OWNER_PRIVATE_KEY as Hex | undefined;
  const agentPk = process.env.AGENT_PRIVATE_KEY as Hex | undefined;
  const broadcasterPk = process.env.BROADCASTER_PRIVATE_KEY as Hex | undefined;
  if (!ownerPk || !agentPk || !broadcasterPk) {
    throw new Error("OWNER_PRIVATE_KEY, AGENT_PRIVATE_KEY, and BROADCASTER_PRIVATE_KEY are required");
  }

  const domain = process.env.NEXT_PUBLIC_ENS_DOMAIN || "skillguard.eth";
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

  // 1. Register both agents on Sepolia canonical ERC-8004 Identity Registry
  const registerAgentOn8004 = async (ensName: string, roleLabel: string): Promise<bigint> => {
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
    const regLog = receipt.logs.find(
      (l) => l.address.toLowerCase() === SEPOLIA_PROTOCOL_ADDRESSES.ENS.ERC8004IdentityRegistry.toLowerCase()
    );
    const agentId = regLog?.topics?.[1] ? BigInt(regLog.topics[1]) : 0n;
    console.log(`Registered ${ensName} on ERC-8004 -> agentId=${agentId} (tx: ${tx})`);
    return agentId;
  };

  const rebalancerName = `rebalancer.${domain}`;
  const sentinelName = `sentinel.${domain}`;
  const rebalancerId = await registerAgentOn8004(rebalancerName, "DeFi Rebalancer Agent");
  const sentinelId = await registerAgentOn8004(sentinelName, "Security Broadcaster & Quarantine Agent");

  // 2. Check ENSv2 registries for parent domain
  let parentSubregistry = process.env.NEXT_PUBLIC_ENS_USER_REGISTRY as Address | undefined;
  let resolverAddress = process.env.NEXT_PUBLIC_ENS_PERMISSIONED_RESOLVER as Address | undefined;

  try {
    const regs = await getNameRegistries(publicClient, { name: domain });
    if (regs?.[0]) parentSubregistry = regs[0];
  } catch {
    console.warn(`Domain ${domain} registries not resolved yet on ENSv2.`);
  }

  if (!parentSubregistry) {
    throw new Error(
      `Parent domain ${domain} must already be registered on Sepolia ENSv2 (ETHRegistrar ${SEPOLIA_PROTOCOL_ADDRESSES.ENS.ETHRegistrar}). ` +
        `Register ${domain} on Sepolia ENS App first or set NEXT_PUBLIC_ENS_DOMAIN + NEXT_PUBLIC_ENS_USER_REGISTRY.`
    );
  }

  if (!resolverAddress) {
    console.log("Deploying ENSv2 PermissionedResolver via VerifiableFactory...");
    const salt = BigInt(Date.now());
    const deployTx = await ownerWallet.writeContract({
      address: SEPOLIA_PROTOCOL_ADDRESSES.ENS.VerifiableFactory,
      abi: VERIFIABLE_FACTORY_ABI,
      functionName: "deployProxy",
      args: [SEPOLIA_PROTOCOL_ADDRESSES.ENS.PermissionedResolverImpl, salt, "0x"],
    });
    const receipt = await publicClient.waitForTransactionReceipt({ hash: deployTx });
    resolverAddress = receipt.logs[0]?.address;
    console.log(`Deployed PermissionedResolver: ${resolverAddress} (tx: ${deployTx})`);
  }

  if (!resolverAddress) throw new Error("Failed to determine ENSv2 PermissionedResolver address");

  // 3. Create subnames: rebalancer, sentinel, and skills subregistry
  const roleAll = (1n << 28n) - 1n;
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
      roleBitmap: roleAll,
    });
    await publicClient.waitForTransactionReceipt({ hash: tx });
    console.log(`Created ENSv2 subname ${label}.${domain} (tx: ${tx})`);
  }

  // Deploy skills subregistry via VerifiableFactory & attach to skills.<domain>
  const skillsSubTx = await deploySubregistry(ownerWallet, {
    factoryAddress: SEPOLIA_PROTOCOL_ADDRESSES.ENS.VerifiableFactory,
    implAddress: SEPOLIA_PROTOCOL_ADDRESSES.ENS.UserRegistryImpl,
    adminAddress: ownerAccount.address,
    roleBitmap: roleAll,
  });
  const skillsSubReceipt = await publicClient.waitForTransactionReceipt({ hash: skillsSubTx });
  const skillsRegistry = skillsSubReceipt.logs.find(
    (l) => l.address.toLowerCase() !== SEPOLIA_PROTOCOL_ADDRESSES.ENS.VerifiableFactory.toLowerCase()
  )?.address;
  console.log(`Deployed skills.${domain} subregistry: ${skillsRegistry} (tx: ${skillsSubTx})`);

  if (skillsRegistry) {
    const attachSkillsTx = await createSubname(ownerWallet, {
      registryAddress: parentSubregistry,
      label: "skills",
      owner: ownerAccount.address,
      subregistryAddress: skillsRegistry,
      resolverAddress,
      roleBitmap: roleAll,
    });
    await publicClient.waitForTransactionReceipt({ hash: attachSkillsTx });
  }

  if (skillsRegistry) {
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
        roleBitmap: roleAll,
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

  // 4. Write ENSIP-25, ENSIP-26, ENSIP-28, and ENSIP-31 records for rebalancer & sentinel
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

  // Write ENSIP-28 & ENSIP-31 via ENSIP-24 setData(dnsEncodeName, key, bytes)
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

  // 5. ENSv2 Enhanced Access Control (EAC) Key-Splitting!
  // Rebalancer can ONLY update `agent-status`; Sentinel can ONLY update `skill-trust` and `last-incident-tx`.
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

  fs.writeFileSync(
    deployPath,
    JSON.stringify(
      {
        ...deployments,
        ensDomain: domain,
        ensUserRegistry: parentSubregistry,
        ensSkillsRegistry: skillsRegistry,
        ensPermissionedResolver: resolverAddress,
        rebalancerAgentId: rebalancerId.toString(),
        sentinelAgentId: sentinelId.toString(),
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
