import { getRecords, getResolver } from "@ensdomains/ensjs/public";
import { computeResolverResource, hasRoles } from "@ensdomains/ensjs/public/v2";
import { dnsEncodeName, encodeRoleBitmap, registryRoles } from "@ensdomains/ensjs/utils/v2";
import { createSubname, setRecords } from "@ensdomains/ensjs/wallet/v2";
import {
  createWalletClient,
  decodeAbiParameters,
  http,
  namehash,
  parseAbi,
  recoverTypedDataAddress,
  verifyMessage,
  zeroAddress,
  type Address,
  type Hex,
} from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { addEnsContracts } from "@ensdomains/ensjs";
import { sepolia } from "viem/chains";
import { SEPOLIA_PROTOCOL_ADDRESSES } from "@/config/contracts.sepolia";
import { getSepoliaPublicClient, getRuntimeConfig } from "./config";

const ERC8004_ABI = parseAbi([
  "function tokenURI(uint256 tokenId) external view returns (string)",
  "function ownerOf(uint256 tokenId) external view returns (address)",
]);

const PERMISSIONED_RESOLVER_ABI = parseAbi([
  "function data(bytes name, string key) external view returns (bytes)",
  "function text(bytes name, string key) external view returns (string)",
]);

const ROLE_SET_TEXT = 1n << 4n;

export interface ResolvedAgentEnsProfile {
  ensName: string;
  resolverAddress: Address | null;
  ethAddress: Address | null;
  alias: string | null;
  description: string | null;
  agentContext: string | null;
  mcpEndpoint: string | null;
  agentStatus: string | null;
  erc8004AgentId: string | null;
  ensip25Verified: boolean;
  ensip28BoundAccounts: Address[];
  ensip28ConsentValid: boolean;
  ensip31PaymentPrefHex: Hex | null;
  eacCanWriteAgentStatusOnly: boolean;
}

export interface SkillTrustState {
  skillId: string;
  ensSubname: string;
  trustStatus: "VERIFIED" | "QUARANTINED" | "UNCONFIGURED";
  lastIncidentTx: string | null;
}

export function toErc7930Sepolia(addr: Address): Hex {
  return `0x0001000003aa36a714${addr.slice(2).toLowerCase()}` as Hex;
}

export async function resolveAgentProfile(
  ensName: string,
  expectedAgentHotKey?: Address
): Promise<ResolvedAgentEnsProfile> {
  const client = getSepoliaPublicClient();
  const cfg = getRuntimeConfig();
  const erc7930 = toErc7930Sepolia(SEPOLIA_PROTOCOL_ADDRESSES.ENS.ERC8004IdentityRegistry);

  const resolverFromEns = await getResolver(client, { name: ensName }).catch(() => null);
  const resolverAddress =
    (resolverFromEns as Address | null) ||
    (cfg.ensPermissionedResolver !== zeroAddress ? cfg.ensPermissionedResolver : null);

  const agentIdGuess = ensName.startsWith("sentinel.")
    ? process.env.NEXT_PUBLIC_ERC8004_SENTINEL_ID || ""
    : process.env.NEXT_PUBLIC_ERC8004_AGENT_ID || "";

  const textKeys = [
    "alias",
    "description",
    "agent-context",
    "agent-endpoint[mcp]",
    "agent-status",
    ...(agentIdGuess ? [`agent-registration[${erc7930}][${agentIdGuess}]`] : []),
  ];

  const records = await getRecords(client, {
    name: ensName,
    coins: ["ETH"],
    texts: textKeys,
  }).catch(() => null);

  const findText = (k: string) =>
    records?.texts?.find((t) => t.key === k)?.value || null;

  const ethAddress = (records?.coins?.[0]?.value as Address | undefined) || null;

  // Read ENSIP-25 bidirectional verification via ERC-8004 tokenURI
  let erc8004AgentId: string | null = agentIdGuess || null;
  let ensip25Verified = false;
  if (erc8004AgentId) {
    const forwardClaim = findText(`agent-registration[${erc7930}][${erc8004AgentId}]`);
    if (forwardClaim && forwardClaim.length > 0) {
      try {
        const uri = await client.readContract({
          address: SEPOLIA_PROTOCOL_ADDRESSES.ENS.ERC8004IdentityRegistry,
          abi: ERC8004_ABI,
          functionName: "tokenURI",
          args: [BigInt(erc8004AgentId)],
        });
        if (uri.startsWith("data:application/json;base64,")) {
          const decoded = JSON.parse(
            Buffer.from(uri.replace("data:application/json;base64,", ""), "base64").toString("utf8")
          ) as { services?: { name: string; endpoint: string }[] };
          ensip25Verified = Boolean(
            decoded.services?.some(
              (s) => s.name === "ENS" && s.endpoint.toLowerCase() === ensName.toLowerCase()
            )
          );
        }
      } catch {
        ensip25Verified = false;
      }
    }
  }

  // Read ENSIP-28 & ENSIP-31 binary ENSIP-24 records from PermissionedResolver
  let ensip28BoundAccounts: Address[] = [];
  let ensip28ConsentValid = false;
  let ensip31PaymentPrefHex: Hex | null = null;

  if (resolverAddress) {
    const dnsName = dnsEncodeName(ensName);
    const [accountsData, paymentData] = await Promise.all([
      client
        .readContract({
          address: resolverAddress,
          abi: PERMISSIONED_RESOLVER_ABI,
          functionName: "data",
          args: [dnsName, "accounts[11155111]"],
        })
        .catch(() => "0x" as Hex),
      client
        .readContract({
          address: resolverAddress,
          abi: PERMISSIONED_RESOLVER_ABI,
          functionName: "data",
          args: [dnsName, "payment-preference"],
        })
        .catch(() => "0x" as Hex),
    ]);

    if (accountsData && accountsData !== "0x") {
      try {
        const [decodedAddrs] = decodeAbiParameters([{ type: "address[]" }], accountsData);
        ensip28BoundAccounts = [...decodedAddrs];

        if (ensip28BoundAccounts.length > 0) {
          const primaryVault = ensip28BoundAccounts[0];
          const consentData = await client
            .readContract({
              address: resolverAddress,
              abi: PERMISSIONED_RESOLVER_ABI,
              functionName: "data",
              args: [dnsName, `accounts[11155111][${primaryVault.toLowerCase()}]`],
            })
            .catch(() => "0x" as Hex);

          if (consentData && consentData !== "0x") {
            const [expiresAt, sig] = decodeAbiParameters(
              [{ type: "uint256" }, { type: "bytes" }],
              consentData
            );
            const recovered = await recoverTypedDataAddress({
              domain: { name: "ENS Name Owned Accounts", version: "1", chainId: 11155111 },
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
                node: namehash(ensName),
                accountChainId: 11155111n,
                account: primaryVault,
                expiresAt,
              },
              signature: sig,
            });
            const notExpired = expiresAt > BigInt(Math.floor(Date.now() / 1000));
            ensip28ConsentValid = notExpired && recovered !== zeroAddress;
          }
        }
      } catch {
        ensip28BoundAccounts = [];
      }
    }

    if (paymentData && paymentData !== "0x") {
      ensip31PaymentPrefHex = paymentData;
    }
  }

  // Check ENSv2 EAC key-splitting: agent hot key has ROLE_SET_TEXT on keccak256("agent-status"), NOT root!
  let eacCanWriteAgentStatusOnly = false;
  if (resolverAddress && expectedAgentHotKey) {
    try {
      const statusResource = computeResolverResource({ kind: "text", key: "agent-status" });
      const [hasStatusRole, hasRootAddrRole] = await Promise.all([
        hasRoles(client, {
          resolverAddress,
          resource: statusResource,
          account: expectedAgentHotKey,
          roles: ["ROLE_SET_TEXT"],
        }),
        hasRoles(client, {
          resolverAddress,
          account: expectedAgentHotKey,
          roles: ["ROLE_SET_ADDRESS"],
        }),
      ]);
      eacCanWriteAgentStatusOnly = Boolean(hasStatusRole && !hasRootAddrRole);
    } catch {
      eacCanWriteAgentStatusOnly = false;
    }
  }

  return {
    ensName,
    resolverAddress,
    ethAddress,
    alias: findText("alias"),
    description: findText("description"),
    agentContext: findText("agent-context"),
    mcpEndpoint: findText("agent-endpoint[mcp]"),
    agentStatus: findText("agent-status"),
    erc8004AgentId,
    ensip25Verified,
    ensip28BoundAccounts,
    ensip28ConsentValid,
    ensip31PaymentPrefHex,
    eacCanWriteAgentStatusOnly,
  };
}

export async function readSkillTrustStatus(
  skillId: string,
  ensSubname: string
): Promise<SkillTrustState> {
  const client = getSepoliaPublicClient();
  const cfg = getRuntimeConfig();

  const records = await getRecords(client, {
    name: ensSubname,
    texts: ["skill-trust", "last-incident-tx"],
  }).catch(() => null);

  let trust = records?.texts?.find((t) => t.key === "skill-trust")?.value;
  let incident = records?.texts?.find((t) => t.key === "last-incident-tx")?.value || null;

  if (!trust && cfg.ensPermissionedResolver !== zeroAddress) {
    const dnsName = dnsEncodeName(ensSubname);
    trust = await client
      .readContract({
        address: cfg.ensPermissionedResolver,
        abi: PERMISSIONED_RESOLVER_ABI,
        functionName: "text",
        args: [dnsName, "skill-trust"],
      })
      .catch(() => "");
    incident = await client
      .readContract({
        address: cfg.ensPermissionedResolver,
        abi: PERMISSIONED_RESOLVER_ABI,
        functionName: "text",
        args: [dnsName, "last-incident-tx"],
      })
      .catch(() => null);
  }

  const normalized =
    trust === "QUARANTINED"
      ? "QUARANTINED"
      : trust === "VERIFIED"
        ? "VERIFIED"
        : "UNCONFIGURED";

  return {
    skillId,
    ensSubname,
    trustStatus: normalized,
    lastIncidentTx: incident && incident !== "none" ? incident : null,
  };
}

/**
 * Sentinel Agent autonomously quarantines a compromised skill on ENSv2 using its
 * scoped EAC PermissionedResolver roles (`skill-trust` and `last-incident-tx`).
 */
export async function sentinelWriteSkillTrust(
  ensSubname: string,
  trustStatus: "VERIFIED" | "QUARANTINED",
  incidentTxHash: string
): Promise<{ txHash: Hex | null; error: string | null }> {
  const sentinelPk = process.env.BROADCASTER_PRIVATE_KEY as Hex | undefined;
  const cfg = getRuntimeConfig();
  if (!sentinelPk || cfg.ensPermissionedResolver === zeroAddress) {
    return { txHash: null, error: "Sentinel key or ENSv2 PermissionedResolver not configured" };
  }

  try {
    const ensSepolia = addEnsContracts(sepolia);
    const sentinelAccount = privateKeyToAccount(sentinelPk);
    const walletClient = createWalletClient({
      account: sentinelAccount,
      chain: ensSepolia,
      transport: http(cfg.rpcUrl),
    });
    const publicClient = getSepoliaPublicClient(cfg.rpcUrl);

    const hash = await setRecords(walletClient, {
      name: ensSubname,
      resolverAddress: cfg.ensPermissionedResolver,
      texts: [
        { key: "skill-trust", value: trustStatus },
        { key: "last-incident-tx", value: incidentTxHash || "none" },
      ],
    });
    await publicClient.waitForTransactionReceipt({ hash });
    return { txHash: hash, error: null };
  } catch (err) {
    return {
      txHash: null,
      error: err instanceof Error ? err.message : "Failed to update ENSv2 skill-trust record",
    };
  }
}

/**
 * Registers and verifies a brand-new skill subname under `skills.<ensDomain>` on Sepolia ENSv2
 * with `skill-trust = VERIFIED`, `agent-context`, and `skill-hash`.
 */
export async function registerSkillSubnameOnEns(
  rawLabel: string,
  description: string,
  skillHashHex: string
): Promise<{
  ensSubname: string;
  createTxHash: Hex | null;
  recordsTxHash: Hex | null;
  error: string | null;
}> {
  const cleanLabel = rawLabel
    .toLowerCase()
    .replace(/[^a-z0-9-]/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 32);

  const cfg = getRuntimeConfig();
  const ensSubname = `${cleanLabel}.skills.${cfg.ensDomain}`;
  const ownerPk = process.env.OWNER_PRIVATE_KEY as Hex | undefined;

  if (!cleanLabel) {
    return { ensSubname, createTxHash: null, recordsTxHash: null, error: "Invalid subname label" };
  }
  if (!ownerPk || cfg.ensSkillsRegistry === zeroAddress || cfg.ensPermissionedResolver === zeroAddress) {
    return {
      ensSubname,
      createTxHash: null,
      recordsTxHash: null,
      error: "Owner key or ENSv2 SkillsRegistry not configured",
    };
  }

  try {
    const ensSepolia = addEnsContracts(sepolia);
    const ownerAccount = privateKeyToAccount(ownerPk);
    const ownerWallet = createWalletClient({
      account: ownerAccount,
      chain: ensSepolia,
      transport: http(cfg.rpcUrl),
    });
    const publicClient = getSepoliaPublicClient(cfg.rpcUrl);
    const roleBitmap = encodeRoleBitmap(
      Object.keys(registryRoles) as (keyof typeof registryRoles)[]
    );

    const createTxHash = await createSubname(ownerWallet, {
      registryAddress: cfg.ensSkillsRegistry,
      label: cleanLabel,
      owner: ownerAccount.address,
      subregistryAddress: zeroAddress,
      resolverAddress: cfg.ensPermissionedResolver,
      roleBitmap,
    });
    await publicClient.waitForTransactionReceipt({ hash: createTxHash });

    const recordsTxHash = await setRecords(ownerWallet, {
      name: ensSubname,
      resolverAddress: cfg.ensPermissionedResolver,
      texts: [
        { key: "skill-trust", value: "VERIFIED" },
        { key: "last-incident-tx", value: "none" },
        { key: "skill-hash", value: skillHashHex || "0x0" },
        { key: "agent-context", value: description || `Verified SkillGuard subname ${ensSubname}` },
      ],
    });
    await publicClient.waitForTransactionReceipt({ hash: recordsTxHash });

    return { ensSubname, createTxHash, recordsTxHash, error: null };
  } catch (err) {
    return {
      ensSubname,
      createTxHash: null,
      recordsTxHash: null,
      error: err instanceof Error ? err.message : "Failed to register ENSv2 subname",
    };
  }
}

export { verifyMessage };
