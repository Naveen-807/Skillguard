"use client";

import { useState } from "react";
import {
  ArrowRight,
  Bot,
  ChevronDown,
  ChevronUp,
  ExternalLink,
  Fingerprint,
  Layers,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
} from "lucide-react";
import { SEPOLIA_EXPLORER, SEPOLIA_PROTOCOL_ADDRESSES } from "@/config/contracts.sepolia";
import type { IdentityData } from "./IdentityPolicyHeader";
import type { RunAttempt } from "./ExecutionAuditConsole";

function shortAddr(addr?: string | null) {
  if (!addr || addr === "0x0000000000000000000000000000000000000000") return "Unset";
  return `${addr.slice(0, 6)}...${addr.slice(-4)}`;
}

type NodeState = "idle" | "active" | "passed" | "stopped" | "held";

function computeLayerStates(
  running: boolean,
  executing: boolean,
  latestRun: RunAttempt | null
): [NodeState, NodeState, NodeState, NodeState] {
  if (running && !executing) return ["active", "active", "idle", "idle"];
  if (executing) return ["passed", "passed", "active", "active"];
  if (!latestRun) return ["idle", "idle", "idle", "idle"];
  if (latestRun.blockedPreFlight) return ["stopped", "stopped", "idle", "idle"];

  const outcome = latestRun.execution?.outcome;
  if (!outcome) return ["passed", "passed", "idle", "idle"];
  if (outcome === "ALLOWED") return ["passed", "passed", "passed", "passed"];
  if (outcome === "BLOCKED_BY_BLOXCHAIN") return ["passed", "passed", "stopped", "idle"];
  if (outcome === "BLOCKED_BY_UNISWAP_HOOK") return ["passed", "passed", "passed", "stopped"];
  if (outcome === "HELD_FOR_REVIEW") return ["passed", "passed", "held", "idle"];
  return ["idle", "idle", "idle", "idle"];
}

const STATE_STYLES: Record<NodeState, { card: string; badge: string; label: string }> = {
  idle: {
    card: "border-slate-800 bg-slate-900/60",
    badge: "bg-slate-800 text-slate-400",
    label: "READY",
  },
  active: {
    card: "border-sky-500/70 bg-sky-950/30 ring-1 ring-sky-500/30",
    badge: "bg-sky-500/20 text-sky-300 animate-pulse",
    label: "VERIFYING...",
  },
  passed: {
    card: "border-emerald-500/50 bg-emerald-950/20",
    badge: "bg-emerald-500/20 text-emerald-300",
    label: "PASSED",
  },
  stopped: {
    card: "border-rose-500/70 bg-rose-950/35 ring-1 ring-rose-500/30",
    badge: "bg-rose-500/25 text-rose-200",
    label: "BLOCKED HERE",
  },
  held: {
    card: "border-amber-500/60 bg-amber-950/30 ring-1 ring-amber-500/20",
    badge: "bg-amber-500/20 text-amber-300",
    label: "HELD IN TIMELOCK",
  },
};

export function ArchitecturePipeline({
  data,
  running,
  executing,
  latestRun,
}: {
  data: IdentityData | null;
  running: boolean;
  executing: boolean;
  latestRun: RunAttempt | null;
}) {
  const [showSponsors, setShowSponsors] = useState(true);
  const states = computeLayerStates(running, executing, latestRun);

  const layers = [
    {
      num: "Layer 1",
      title: "AI Skill + Gemini LLM",
      subtitle: "Reads SKILL.md (even if prompt-injected) & proposes an action",
      icon: Bot,
      accent: "text-sky-400",
      state: states[0],
    },
    {
      num: "Layer 2",
      title: "ENSv2 + ERC-8004",
      subtitle: `Verifies ${data?.config.ensDomain || "skillguard.eth"} trust & quarantines compromised skills`,
      icon: Fingerprint,
      accent: "text-cyan-400",
      state: states[1],
    },
    {
      num: "Layer 3",
      title: "Particle CS Bloxchain",
      subtitle: "Deny-by-default whitelist: blocks USDC drains & holds policy updates",
      icon: Layers,
      accent: "text-purple-400",
      state: states[2],
    },
    {
      num: "Layer 4",
      title: "Uniswap v4 Hook",
      subtitle: `beforeSwap cap (${data?.uniswap.maxSwapEth || "0.01"} ETH / ${data?.uniswap.cooldownSeconds ?? 15}s) stops Trojan swaps`,
      icon: Sparkles,
      accent: "text-pink-400",
      state: states[3],
    },
  ];

  return (
    <section className="mx-auto max-w-7xl px-4 pt-5 sm:px-6">
      {/* 4-Layer Live Pipeline */}
      <div className="rounded-2xl border border-slate-800/90 bg-[#0b111e] p-4 shadow-lg shadow-black/20">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <ShieldCheck className="h-4 w-4 text-emerald-400" />
            <h2 className="text-xs font-bold uppercase tracking-wider text-slate-200">
              How SkillGuard Works — 4-Layer On-Chain Execution Sandbox
            </h2>
          </div>

          <button
            type="button"
            onClick={() => setShowSponsors((v) => !v)}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1 text-[11px] font-medium text-slate-200 hover:bg-slate-800"
          >
            <span>Sponsor Track Contracts (Sepolia)</span>
            {showSponsors ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
          </button>
        </div>

        <div className="grid gap-2.5 md:grid-cols-4">
          {layers.map((layer, idx) => {
            const Icon = layer.icon;
            const st = STATE_STYLES[layer.state];
            return (
              <div key={layer.num} className="relative flex items-stretch">
                <div className={`flex w-full flex-col justify-between rounded-xl border p-3 transition ${st.card}`}>
                  <div className="flex items-center justify-between gap-2">
                    <span className={`inline-flex items-center gap-1.5 text-[11px] font-bold uppercase ${layer.accent}`}>
                      <Icon className="h-3.5 w-3.5" />
                      {layer.num}
                    </span>
                    <span className={`rounded px-1.5 py-0.5 text-[10px] font-bold ${st.badge}`}>
                      {st.label}
                    </span>
                  </div>
                  <div className="mt-1.5 text-sm font-semibold text-white">{layer.title}</div>
                  <p className="mt-0.5 text-[11px] leading-snug text-slate-400">{layer.subtitle}</p>
                </div>
                {idx < layers.length - 1 && (
                  <div className="hidden items-center px-1 text-slate-600 md:flex">
                    <ArrowRight className="h-4 w-4 shrink-0" />
                  </div>
                )}
              </div>
            );
          })}
        </div>

        {/* 3 Sponsor Track Cards */}
        {showSponsors && data && (
          <div className="mt-3 grid gap-3 border-t border-slate-800/80 pt-3 md:grid-cols-3">
            {/* ENS ENSv2 */}
            <div className="rounded-xl border border-sky-500/25 bg-sky-950/15 p-3">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold text-sky-300">ENS — ENSv2 + ERC-8004</span>
                <span className="rounded bg-sky-500/15 px-1.5 py-0.5 font-mono text-[10px] text-sky-300">
                  {data.config.ensDomain}
                </span>
              </div>
              <p className="mt-1 text-[11px] leading-relaxed text-slate-300">
                2-agent ERC-8004 swarm (<span className="font-mono text-white">#{data.ens.rebalancer.erc8004AgentId || "12030"}</span> &{" "}
                <span className="font-mono text-white">#{data.ens.sentinel.erc8004AgentId || "12031"}</span>), ENSIP-25/26/28/31 records, and EAC key-splitting so Sentinel autonomously quarantines poisoned skills.
              </p>
              <div className="mt-2 flex flex-wrap gap-1.5 font-mono text-[10px]">
                <a
                  href={`${SEPOLIA_EXPLORER}/address/${data.config.ensPermissionedResolver}`}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 rounded border border-sky-500/30 bg-sky-950/40 px-2 py-0.5 text-sky-300 hover:bg-sky-900/50"
                >
                  Resolver {shortAddr(data.config.ensPermissionedResolver)} <ExternalLink className="h-2.5 w-2.5" />
                </a>
                <a
                  href={`${SEPOLIA_EXPLORER}/address/${data.config.ensUserRegistry}`}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 rounded border border-sky-500/30 bg-sky-950/40 px-2 py-0.5 text-sky-300 hover:bg-sky-900/50"
                >
                  Registry {shortAddr(data.config.ensUserRegistry)} <ExternalLink className="h-2.5 w-2.5" />
                </a>
              </div>
            </div>

            {/* Particle CS Bloxchain */}
            <div className="rounded-xl border border-purple-500/25 bg-purple-950/15 p-3">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold text-purple-300">Particle CS — Bloxchain</span>
                <span className="rounded bg-purple-500/15 px-1.5 py-0.5 font-mono text-[10px] text-purple-300">
                  BasicAccount Vault
                </span>
              </div>
              <p className="mt-1 text-[11px] leading-relaxed text-slate-300">
                2-Actor EIP-712 Meta-Tx (<span className="text-white">rebalancer</span> signs →{" "}
                <span className="text-white">sentinel</span> submits), <span className="font-mono text-purple-200">GuardController</span> target/selector allowlist,{" "}
                <span className="font-mono text-purple-200">RuntimeRBAC</span>, and 24h Timelock queue.
              </p>
              <div className="mt-2 flex flex-wrap gap-1.5 font-mono text-[10px]">
                <a
                  href={`${SEPOLIA_EXPLORER}/address/${data.config.bloxchainAccount}`}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 rounded border border-purple-500/30 bg-purple-950/40 px-2 py-0.5 text-purple-300 hover:bg-purple-900/50"
                >
                  Vault {shortAddr(data.config.bloxchainAccount)} <ExternalLink className="h-2.5 w-2.5" />
                </a>
                <a
                  href={`${SEPOLIA_EXPLORER}/address/${SEPOLIA_PROTOCOL_ADDRESSES.BLOXCHAIN.BasicFactory}`}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 rounded border border-purple-500/30 bg-purple-950/40 px-2 py-0.5 text-purple-300 hover:bg-purple-900/50"
                >
                  BasicFactory <ExternalLink className="h-2.5 w-2.5" />
                </a>
              </div>
            </div>

            {/* Uniswap v4 */}
            <div className="rounded-xl border border-pink-500/25 bg-pink-950/15 p-3">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold text-pink-300">Uniswap Foundation — v4 Hook</span>
                <span className="rounded bg-pink-500/15 px-1.5 py-0.5 font-mono text-[10px] text-pink-300">
                  0.05% ETH/USDC Pool
                </span>
              </div>
              <p className="mt-1 text-[11px] leading-relaxed text-slate-300">
                Custom <span className="font-mono text-pink-200">AgentGuardHook</span> (<span className="font-mono">0x0080</span>) +{" "}
                <span className="font-mono text-pink-200">SafeSwapAdapter</span> (<span className="font-mono">IMsgSender</span>) enforce {data.uniswap.maxSwapEth} ETH max swap &{" "}
                {data.uniswap.cooldownSeconds}s cooldown on Sepolia.
              </p>
              <div className="mt-2 flex flex-wrap gap-1.5 font-mono text-[10px]">
                <a
                  href={`${SEPOLIA_EXPLORER}/address/${data.config.agentGuardHook}`}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 rounded border border-pink-500/30 bg-pink-950/40 px-2 py-0.5 text-pink-300 hover:bg-pink-900/50"
                >
                  Hook {shortAddr(data.config.agentGuardHook)} <ExternalLink className="h-2.5 w-2.5" />
                </a>
                <a
                  href={`${SEPOLIA_EXPLORER}/address/${data.config.safeSwapAdapter}`}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 rounded border border-pink-500/30 bg-pink-950/40 px-2 py-0.5 text-pink-300 hover:bg-pink-900/50"
                >
                  Adapter {shortAddr(data.config.safeSwapAdapter)} <ExternalLink className="h-2.5 w-2.5" />
                </a>
              </div>
            </div>
          </div>
        )}
      </div>
    </section>
  );
}

export { ShieldAlert };
