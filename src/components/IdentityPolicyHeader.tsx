"use client";

import { useState } from "react";
import { CheckCircle2, ExternalLink, Lock, Search, Shield, ShieldAlert, Wallet, XCircle } from "lucide-react";
import { useAccount, useConnect, useDisconnect } from "wagmi";
import { SEPOLIA_EXPLORER } from "@/config/contracts.sepolia";

export interface IdentityData {
  config: {
    ensDomain: string;
    agentEnsName: string;
    sentinelEnsName: string;
    bloxchainAccount: string;
    safeSwapAdapter: string;
    agentGuardHook: string;
    ensUserRegistry: string;
    ensPermissionedResolver: string;
    poolFee: number;
    poolTickSpacing: number;
    attackerAddress: string;
    agentHotKey: string | null;
    sentinelHotKey: string | null;
  };
  ens: {
    rebalancer: {
      ensName: string;
      alias: string | null;
      agentContext: string | null;
      mcpEndpoint: string | null;
      agentStatus: string | null;
      erc8004AgentId: string | null;
      ensip25Verified: boolean;
      ensip28BoundAccounts: string[];
      ensip28ConsentValid: boolean;
      ensip31PaymentPrefHex: string | null;
      eacCanWriteAgentStatusOnly: boolean;
    };
    sentinel: {
      ensName: string;
      erc8004AgentId: string | null;
      ensip25Verified: boolean;
      agentStatus: string | null;
    };
  };
  bloxchain: {
    accountAddress: string;
    ownerAddress: string | null;
    broadcasterAddress: string | null;
    timeLockPeriodSec: number;
    agentHasRole: boolean;
    swapWhitelisted: boolean;
    policyWhitelisted: boolean;
    erc20TransferWhitelisted: boolean;
  };
  uniswap: {
    poolInitialized: boolean;
    maxSwapEth: string;
    cooldownSeconds: number;
    enforced: boolean;
    liveQuoteFor002Eth: string;
    quoteSource: string;
  };
  balances: {
    vault: { ethFormatted: string; usdcFormatted: string };
    agent: { ethFormatted: string; usdcFormatted: string };
    attacker: { ethFormatted: string; usdcFormatted: string };
  };
}

function shortAddr(addr?: string | null) {
  if (!addr || addr === "0x0000000000000000000000000000000000000000") return "Not Deployed";
  return `${addr.slice(0, 6)}...${addr.slice(-4)}`;
}

export function IdentityPolicyHeader({
  data,
  loading,
  onResolveEns,
}: {
  data: IdentityData | null;
  loading: boolean;
  onResolveEns: (ensName: string) => void;
}) {
  const [ensInput, setEnsInput] = useState(data?.config.agentEnsName || "rebalancer.skillguard.eth");
  const { address, isConnected } = useAccount();
  const { connect, connectors } = useConnect();
  const { disconnect } = useDisconnect();

  const reb = data?.ens.rebalancer;
  const sent = data?.ens.sentinel;

  return (
    <header className="border-b border-slate-800 bg-[#0a0f1a]/95 backdrop-blur">
      <div className="mx-auto max-w-7xl px-4 py-4 sm:px-6">
        {/* Top Row: Brand, Dynamic ENSv2 Search, Owner Wallet */}
        <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl border border-emerald-500/40 bg-emerald-500/10 text-emerald-400">
              <Shield className="h-5 w-5" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h1 className="text-lg font-bold tracking-tight text-white">SkillGuard</h1>
                <span className="rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2 py-0.5 text-[11px] font-medium text-emerald-300">
                  Sepolia 11155111
                </span>
              </div>
              <p className="text-xs text-slate-400">
                On-Chain Runtime Firewall for AI Agents — Live on Ethereum Sepolia Testnet
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <form
              onSubmit={(e) => {
                e.preventDefault();
                onResolveEns(ensInput);
              }}
              className="flex items-center rounded-lg border border-slate-700 bg-slate-900/90 px-2.5 py-1.5"
            >
              <Search className="mr-2 h-3.5 w-3.5 text-slate-400" />
              <input
                value={ensInput}
                onChange={(e) => setEnsInput(e.target.value)}
                placeholder="rebalancer.skillguard.eth"
                className="w-52 bg-transparent font-mono text-xs text-slate-200 outline-none placeholder:text-slate-500"
              />
              <button
                type="submit"
                disabled={loading}
                className="ml-2 rounded bg-slate-800 px-2 py-0.5 text-[11px] font-medium text-slate-200 hover:bg-slate-700 disabled:opacity-50"
              >
                {loading ? "Resolving..." : "Resolve ENSv2"}
              </button>
            </form>

            {isConnected ? (
              <button
                onClick={() => disconnect()}
                className="flex items-center gap-2 rounded-lg border border-emerald-500/40 bg-emerald-500/10 px-3 py-1.5 text-xs font-medium text-emerald-300 hover:bg-emerald-500/20"
              >
                <Wallet className="h-3.5 w-3.5" />
                <span>Owner: {shortAddr(address)}</span>
              </button>
            ) : (
              <button
                onClick={() => {
                  const connector = connectors[0];
                  if (connector) connect({ connector });
                }}
                className="flex items-center gap-2 rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-1.5 text-xs font-medium text-amber-300 hover:bg-amber-500/20"
              >
                <Wallet className="h-3.5 w-3.5" />
                <span>Connect Human Owner Wallet</span>
              </button>
            )}
          </div>
        </div>

        {/* Policy & Funds Scorecard Grid */}
        {data && (
          <div className="mt-4 grid gap-3 lg:grid-cols-3">
            {/* Card 1: ENSv2 + ERC-8004 Swarm Identity */}
            <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-3.5">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-semibold uppercase tracking-wider text-sky-400">
                  1. ENSv2 Swarm + ERC-8004
                </span>
                {reb?.ensip25Verified ? (
                  <span className="inline-flex items-center gap-1 rounded bg-emerald-500/15 px-1.5 py-0.5 text-[10px] font-medium text-emerald-300">
                    <CheckCircle2 className="h-3 w-3" /> ENSIP-25 Verified (#{reb.erc8004AgentId})
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1 rounded bg-slate-800 px-1.5 py-0.5 text-[10px] text-slate-400">
                    ENSIP-25 Pending Setup
                  </span>
                )}
              </div>

              <div className="mt-2 space-y-1 font-mono text-xs">
                <div className="flex items-center justify-between">
                  <span className="text-slate-400">Rebalancer Agent:</span>
                  {data.config.agentHotKey ? (
                    <a
                      href={`${SEPOLIA_EXPLORER}/address/${data.config.agentHotKey}`}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1 text-white hover:text-sky-300"
                    >
                      {reb?.ensName} <ExternalLink className="h-3 w-3 text-slate-500" />
                    </a>
                  ) : (
                    <span className="text-white">{reb?.ensName}</span>
                  )}
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-slate-400">Sentinel Auditor:</span>
                  {data.config.sentinelHotKey ? (
                    <a
                      href={`${SEPOLIA_EXPLORER}/address/${data.config.sentinelHotKey}`}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1 text-sky-300 hover:underline"
                    >
                      {sent?.ensName} {sent?.ensip25Verified ? "✅" : ""}
                      <ExternalLink className="h-3 w-3 text-slate-500" />
                    </a>
                  ) : (
                    <span className="text-sky-300">
                      {sent?.ensName} {sent?.ensip25Verified ? "✅" : ""}
                    </span>
                  )}
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-slate-400">Protected Vault:</span>
                  <a
                    href={`${SEPOLIA_EXPLORER}/address/${data.config.bloxchainAccount}`}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 text-emerald-400 hover:underline"
                  >
                    {shortAddr(data.config.bloxchainAccount)}{" "}
                    {reb?.ensip28ConsentValid ? "✅" : ""}
                    <ExternalLink className="h-3 w-3" />
                  </a>
                </div>
                <div className="flex items-center justify-between text-[11px]">
                  <span className="text-slate-400">ENSv2 Role Split:</span>
                  <span className={reb?.eacCanWriteAgentStatusOnly ? "text-emerald-300" : "text-amber-300"}>
                    {reb?.eacCanWriteAgentStatusOnly
                      ? "Only Sentinel can quarantine ✅"
                      : "Scoped EAC active"}
                  </span>
                </div>
              </div>
            </div>

            {/* Card 2: Bloxchain + Uniswap v4 Guardrails */}
            <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-3.5">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-semibold uppercase tracking-wider text-purple-400">
                  2. Bloxchain + Uniswap v4 Policy
                </span>
                <span className="inline-flex items-center gap-1 rounded bg-purple-500/15 px-1.5 py-0.5 text-[10px] font-medium text-purple-300">
                  <Lock className="h-3 w-3" /> Deny-by-Default
                </span>
              </div>

              <div className="mt-2 space-y-1 font-mono text-xs">
                <div className="flex items-center justify-between">
                  <span className="text-slate-400">Allowed Swap Route:</span>
                  <span className={data.bloxchain.swapWhitelisted ? "text-emerald-400" : "text-slate-400"}>
                    {data.bloxchain.swapWhitelisted ? "SafeSwapAdapter ✅" : "Not Whitelisted"}
                  </span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-slate-400">Direct Token Transfers:</span>
                  <span className={!data.bloxchain.erc20TransferWhitelisted ? "text-rose-400" : "text-amber-300"}>
                    {!data.bloxchain.erc20TransferWhitelisted ? "Blocked On-Chain ❌" : "Exposed"}
                  </span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-slate-400">Max Swap Cap (Hook):</span>
                  <span className="text-pink-300">
                    {data.uniswap.maxSwapEth} ETH / {data.uniswap.cooldownSeconds}s
                  </span>
                </div>
                <div className="flex items-center justify-between text-[11px]">
                  <span className="text-slate-400">Live Pool Rate (0.002 ETH):</span>
                  <span className="font-semibold text-white">
                    ≈ {data.uniswap.liveQuoteFor002Eth} Circle USDC
                  </span>
                </div>
              </div>
            </div>

            {/* Card 3: Funds at Risk Scorecard */}
            <div className="rounded-xl border border-emerald-500/30 bg-emerald-950/20 p-3.5">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-semibold uppercase tracking-wider text-emerald-400">
                  3. Funds at Risk (Live Sepolia)
                </span>
                <span className="rounded bg-emerald-500/20 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-300">
                  Protected Vault
                </span>
              </div>

              <div className="mt-2 space-y-1.5 font-mono text-xs">
                <div className="flex items-center justify-between rounded bg-slate-900/70 px-2 py-1">
                  <span className="text-slate-300">Bloxchain Vault:</span>
                  <span className="font-bold text-white">
                    {data.balances.vault.ethFormatted} ETH | {data.balances.vault.usdcFormatted} USDC
                  </span>
                </div>
                <div className="flex items-center justify-between px-2">
                  <span className="text-slate-400">Agent Hot Key:</span>
                  <span className="text-slate-300">
                    {data.balances.agent.ethFormatted} ETH (gas) | {data.balances.agent.usdcFormatted} USDC
                  </span>
                </div>
                <div className="flex items-center justify-between px-2">
                  <span className="flex items-center gap-1 text-rose-300">
                    <ShieldAlert className="h-3 w-3" /> Attacker Wallet:
                  </span>
                  <span className="font-semibold text-rose-400">
                    {data.balances.attacker.usdcFormatted} USDC
                  </span>
                </div>
              </div>
            </div>
          </div>
        )}
      </div>
    </header>
  );
}

export { XCircle };
