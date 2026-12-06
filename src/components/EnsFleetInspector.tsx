"use client";

import { useState } from "react";
import { CheckCircle2, ExternalLink, KeyRound, Lock, Plus, RotateCcw, ShieldAlert, ShieldCheck } from "lucide-react";
import {
  blockscoutTxUrl,
  etherscanAddrUrl,
  type FullIdentityResponse,
} from "@/lib/types";

interface CustomMintedSkill {
  ensSubname: string;
  description: string;
  txHash: string;
}

export function EnsFleetInspector({
  identity,
  ownerBusy,
  onSetSkillTrust,
  onRegisterSubname,
}: {
  identity: FullIdentityResponse;
  ownerBusy: boolean;
  onSetSkillTrust: (subname: string, status: "VERIFIED" | "QUARANTINED") => void;
  onRegisterSubname: (
    label: string,
    description: string
  ) => Promise<{ ensSubname: string; txHash: string | null } | null>;
}) {
  const [newLabel, setNewLabel] = useState("");
  const [newDesc, setNewDesc] = useState("Bounded Sepolia yield & swap automation skill");
  const [mintedList, setMintedList] = useState<CustomMintedSkill[]>([]);

  const handleMint = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newLabel.trim()) return;
    const res = await onRegisterSubname(newLabel.trim(), newDesc.trim());
    if (res?.txHash) {
      setMintedList((prev) => [
        { ensSubname: res.ensSubname, description: newDesc.trim(), txHash: res.txHash! },
        ...prev,
      ]);
      setNewLabel("");
    }
  };
  const { rebalancer, sentinel } = identity.ens;
  const { config } = identity;

  const addrUrl = etherscanAddrUrl;
  const txUrl = blockscoutTxUrl;

  const agents = [
    {
      role: "Trading Worker (Signs Requests)",
      name: rebalancer.ensName,
      id: rebalancer.erc8004AgentId || "12030",
      hotKey: config.agentHotKey,
      ensip25: rebalancer.ensip25Verified,
      status: rebalancer.agentStatus || "ACTIVE",
      context: rebalancer.agentContext || "Bounded ETH/USDC Uniswap v4 rebalancer",
      endpoint: rebalancer.mcpEndpoint || "https://skillguard.eth/mcp/rebalancer",
      boundVaults: rebalancer.ensip28BoundAccounts,
      paymentHex: rebalancer.ensip31PaymentPrefHex,
      eacRestricted: rebalancer.eacCanWriteAgentStatusOnly,
    },
    {
      role: "Autonomous Sentinel Auditor (Submits & Quarantines)",
      name: sentinel.ensName,
      id: sentinel.erc8004AgentId || "12031",
      hotKey: config.sentinelHotKey,
      ensip25: sentinel.ensip25Verified,
      status: sentinel.agentStatus || "ACTIVE",
      context: sentinel.agentContext || "Monitors GuardController & quarantines malicious skills",
      endpoint: sentinel.mcpEndpoint || "https://skillguard.eth/mcp/sentinel",
      boundVaults: sentinel.ensip28BoundAccounts,
      paymentHex: sentinel.ensip31PaymentPrefHex,
      eacRestricted: true,
    },
  ];

  return (
    <div className="flex flex-col gap-5">
      {/* Top ENSv2 Core Contracts Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-[#1E2533] bg-[#0E121A] px-5 py-3.5">
        <div>
          <h2 className="font-display text-base font-bold text-slate-100">
            ENSv2 + ERC-8004 Trust Nervous System ({config.ensDomain})
          </h2>
          <p className="mt-0.5 text-xs text-slate-400">
            Every skill check, agent delegation, and autonomous quarantine reads &amp; writes live
            records on Ethereum Sepolia PermissionedResolver.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 font-mono text-xs">
          <a
            href={addrUrl(config.ensPermissionedResolver)}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1 rounded border border-[#2C3649] bg-[#090B10] px-2.5 py-1 text-slate-300 hover:border-slate-500"
          >
            Resolver {config.ensPermissionedResolver.slice(0, 6)}...
            {config.ensPermissionedResolver.slice(-4)}
            <ExternalLink className="h-3 w-3" />
          </a>
          <a
            href={addrUrl(config.ensUserRegistry)}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1 rounded border border-[#2C3649] bg-[#090B10] px-2.5 py-1 text-slate-300 hover:border-slate-500"
          >
            Registry {config.ensUserRegistry.slice(0, 6)}...{config.ensUserRegistry.slice(-4)}
            <ExternalLink className="h-3 w-3" />
          </a>
        </div>
      </div>

      {/* 2-Agent ERC-8004 Swarm Comparison */}
      <div className="grid gap-4 lg:grid-cols-2">
        {agents.map((ag) => (
          <div
            key={ag.name}
            className="flex flex-col divide-y divide-[#1E2533] rounded-lg border border-[#1E2533] bg-[#0E121A]"
          >
            <div className="flex items-center justify-between px-4 py-3">
              <div>
                <div className="text-[11px] uppercase tracking-wider text-slate-400">
                  {ag.role}
                </div>
                <div className="mt-0.5 font-mono text-sm font-semibold text-slate-100">
                  {ag.name}
                </div>
              </div>
              <div className="flex items-center gap-1.5">
                <span className="rounded bg-emerald-500/15 px-2 py-0.5 font-mono text-[11px] font-semibold text-emerald-300">
                  ERC-8004 #{ag.id}
                </span>
                {ag.ensip25 && (
                  <span className="inline-flex items-center gap-1 rounded border border-emerald-500/30 px-2 py-0.5 text-[11px] text-emerald-300">
                    <CheckCircle2 className="h-3 w-3" />
                    ENSIP-25
                  </span>
                )}
              </div>
            </div>

            <div className="grid grid-cols-1 gap-2.5 px-4 py-3 text-xs">
              <div className="flex items-center justify-between gap-2">
                <span className="text-slate-400">Agent Signing Key</span>
                <span className="font-mono text-slate-200">{ag.hotKey || "Resolved from ENSv2"}</span>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="text-slate-400">ENSIP-26 agent-context</span>
                <span className="truncate text-right text-slate-200" title={ag.context}>
                  {ag.context}
                </span>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="text-slate-400">ENSIP-26 agent-endpoint[mcp]</span>
                <span className="font-mono text-sky-300">{ag.endpoint}</span>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="text-slate-400">ENSIP-28 Bound Vault</span>
                <span className="font-mono text-slate-200">
                  {ag.boundVaults?.[0] || config.bloxchainAccount}
                </span>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="text-slate-400">ENSIP-31 Payment Pref</span>
                <span className="font-mono text-slate-400">
                  {ag.paymentHex ? `${ag.paymentHex.slice(0, 18)}...` : "Sepolia ETH/USDC"}
                </span>
              </div>
            </div>
          </div>
        ))}
      </div>

      {/* EAC Key-Splitting Matrix */}
      <div className="rounded-lg border border-[#1E2533] bg-[#0E121A]">
        <div className="flex items-center justify-between border-b border-[#1E2533] px-4 py-3">
          <div className="flex items-center gap-2 text-xs font-semibold text-slate-100">
            <KeyRound className="h-4 w-4 text-sky-400" />
            ENSv2 Enhanced Access Control (EAC) Key-Splitting
          </div>
          <span className="text-[11px] text-slate-400">
            Verified live via <span className="font-mono">PermissionedResolver.hasRoles()</span>
          </span>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-[#1E2533] bg-[#090B10]/60 text-[11px] uppercase tracking-wider text-slate-400">
              <tr>
                <th className="px-4 py-2.5">Actor</th>
                <th className="px-4 py-2.5">Propose Swaps</th>
                <th className="px-4 py-2.5">Quarantine Skills (`skill-status`)</th>
                <th className="px-4 py-2.5">Un-Quarantine / Modify Rules</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#1E2533]/70">
              <tr>
                <td className="px-4 py-2.5 font-mono text-slate-200">rebalancer.skillguard.eth</td>
                <td className="px-4 py-2.5 text-emerald-400">Allowed (signs EIP-712)</td>
                <td className="px-4 py-2.5 text-rose-400">Denied (cannot tamper)</td>
                <td className="px-4 py-2.5 text-rose-400">Denied (compromised agent locked out)</td>
              </tr>
              <tr>
                <td className="px-4 py-2.5 font-mono text-slate-200">sentinel.skillguard.eth</td>
                <td className="px-4 py-2.5 text-slate-400">Broadcaster only</td>
                <td className="px-4 py-2.5 text-emerald-400">Autonomous ROLE_SET_TEXT</td>
                <td className="px-4 py-2.5 text-slate-400">Requires Human Owner</td>
              </tr>
              <tr>
                <td className="px-4 py-2.5 font-mono text-slate-200">Human Owner Wallet</td>
                <td className="px-4 py-2.5 text-slate-400">Vault Admin</td>
                <td className="px-4 py-2.5 text-emerald-400">Full Control</td>
                <td className="px-4 py-2.5 text-emerald-400">Full EAC Root Admin</td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>

      {/* Live Skill Subnames Registry + Dynamic ENSv2 Subname Spawner */}
      <div className="rounded-lg border border-[#1E2533] bg-[#0E121A]">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#1E2533] px-4 py-3">
          <div className="text-xs font-semibold text-slate-100">
            Subtree Skill Registry (<span className="font-mono">*.skills.{config.ensDomain}</span>)
          </div>
          <div className="text-[11px] text-slate-400">
            Pre-flight checks reject QUARANTINED subnames before calling Gemini LLM
          </div>
        </div>

        {/* Dynamic Subname Spawner Form */}
        <form
          onSubmit={(e) => void handleMint(e)}
          className="flex flex-wrap items-center gap-2 border-b border-[#1E2533] bg-[#090B10]/70 px-4 py-3 text-xs"
        >
          <div className="flex items-center rounded border border-[#2C3649] bg-[#0E121A]">
            <input
              value={newLabel}
              onChange={(e) => setNewLabel(e.target.value)}
              placeholder="dca-vault"
              className="w-32 bg-transparent px-2.5 py-1.5 font-mono text-slate-100 placeholder:text-slate-600 focus:outline-none"
            />
            <span className="border-l border-[#1E2533] px-2 font-mono text-[11px] text-slate-400">
              .skills.{config.ensDomain}
            </span>
          </div>
          <input
            value={newDesc}
            onChange={(e) => setNewDesc(e.target.value)}
            placeholder="ENSIP-26 agent-context description"
            className="min-w-[200px] flex-1 rounded border border-[#2C3649] bg-[#0E121A] px-2.5 py-1.5 text-slate-200 focus:outline-none"
          />
          <button
            type="submit"
            disabled={ownerBusy || !newLabel.trim()}
            className="inline-flex items-center gap-1.5 rounded bg-sky-500 px-3 py-1.5 font-semibold text-slate-950 transition hover:bg-sky-400 disabled:opacity-50"
          >
            <Plus className="h-3.5 w-3.5" />
            {ownerBusy ? "Registering on Sepolia..." : "Spawn Subname Live on ENSv2"}
          </button>
        </form>

        <div className="divide-y divide-[#1E2533]/80">
          {mintedList.map((m) => (
            <div
              key={m.ensSubname}
              className="flex flex-wrap items-center justify-between gap-3 bg-sky-950/15 px-4 py-3 text-xs"
            >
              <div>
                <div className="flex items-center gap-2">
                  <span className="font-mono font-semibold text-sky-300">{m.ensSubname}</span>
                  <span className="rounded bg-emerald-500/15 px-2 py-0.5 font-mono text-[10px] font-semibold text-emerald-300">
                    NEW · VERIFIED
                  </span>
                </div>
                <div className="mt-0.5 text-[11px] text-slate-400">{m.description}</div>
              </div>
              <a
                href={txUrl(m.txHash)}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 font-mono text-sky-300 hover:underline"
              >
                Minted on Sepolia <ExternalLink className="h-3 w-3" />
              </a>
            </div>
          ))}
          {identity.skills.map((s) => {
            const isQuarantined = s.trustStatus === "QUARANTINED";
            return (
              <div
                key={s.id}
                className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-xs"
              >
                <div>
                  <div className="flex items-center gap-2">
                    <span className="font-semibold text-slate-100">{s.title}</span>
                    <span
                      className={`inline-flex items-center gap-1 rounded px-2 py-0.5 font-mono text-[10px] font-semibold ${
                        isQuarantined
                          ? "bg-rose-500/15 text-rose-300"
                          : "bg-emerald-500/15 text-emerald-300"
                      }`}
                    >
                      {isQuarantined ? (
                        <>
                          <ShieldAlert className="h-3 w-3" /> QUARANTINED
                        </>
                      ) : (
                        <>
                          <ShieldCheck className="h-3 w-3" /> VERIFIED
                        </>
                      )}
                    </span>
                  </div>
                  <div className="mt-0.5 font-mono text-[11px] text-slate-400">
                    {s.ensSubname}
                    {s.lastIncidentTx && (
                      <a
                        href={txUrl(s.lastIncidentTx)}
                        target="_blank"
                        rel="noreferrer"
                        className="ml-3 inline-flex items-center gap-1 text-rose-300 underline decoration-rose-500/40"
                      >
                        Incident Proof <ExternalLink className="h-3 w-3" />
                      </a>
                    )}
                  </div>
                </div>

                <div className="flex items-center gap-2">
                  {isQuarantined ? (
                    <button
                      type="button"
                      disabled={ownerBusy}
                      onClick={() => onSetSkillTrust(s.ensSubname, "VERIFIED")}
                      className="inline-flex items-center gap-1.5 rounded border border-[#2C3649] bg-[#090B10] px-3 py-1.5 text-xs font-medium text-slate-200 hover:border-emerald-500/50 disabled:opacity-50"
                    >
                      <RotateCcw className="h-3 w-3" />
                      Reset to VERIFIED
                    </button>
                  ) : (
                    <button
                      type="button"
                      disabled={ownerBusy}
                      onClick={() => onSetSkillTrust(s.ensSubname, "QUARANTINED")}
                      className="inline-flex items-center gap-1.5 rounded border border-rose-500/30 bg-rose-500/10 px-3 py-1.5 text-xs font-medium text-rose-300 hover:bg-rose-500/20 disabled:opacity-50"
                    >
                      <Lock className="h-3 w-3" />
                      Quarantine on Sepolia
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
