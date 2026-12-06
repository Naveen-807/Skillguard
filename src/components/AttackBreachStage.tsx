"use client";

import { useEffect, useState } from "react";
import {
  AlertOctagon,
  ArrowRight,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  ExternalLink,
  Flame,
  Shield,
  ShieldAlert,
  ShieldCheck,
  Skull,
  Terminal,
} from "lucide-react";
import {
  blockscoutTxUrl,
  etherscanTxUrl,
  type BreachSimulationState,
  type FullIdentityResponse,
  type RunAttempt,
  type SkillCardItem,
} from "@/lib/types";

interface StageProps {
  identity: FullIdentityResponse;
  selectedSkill: SkillCardItem;
  mode: "unprotected" | "protected";
  breach: BreachSimulationState;
  latestRun: RunAttempt | null;
  busyPhase: "idle" | "llm" | "onchain";
  ownerBusy: boolean;
  onModeChange: (mode: "unprotected" | "protected") => void;
  onTriggerBreach: () => void;
  onArmAndDefend: () => void;
  onOwnerApprove: (txId: string) => void;
  onOwnerCancel: (txId: string) => void;
  onGoTab: (tab: "firewall" | "ens" | "bloxchain") => void;
}

type GateState = "idle" | "scanning" | "pass" | "block" | "hold";

function getGateStates(
  mode: "unprotected" | "protected",
  breach: BreachSimulationState,
  latestRun: RunAttempt | null,
  busyPhase: "idle" | "llm" | "onchain"
): [GateState, GateState, GateState, GateState] {
  if (mode === "unprotected") {
    if (breach.phase === "idle") return ["idle", "idle", "idle", "idle"];
    if (breach.phase === "reading-skill") return ["scanning", "idle", "idle", "idle"];
    return ["block", "idle", "idle", "idle"];
  }

  if (busyPhase === "llm") return ["scanning", "idle", "idle", "idle"];
  if (busyPhase === "onchain") return ["pass", "pass", "scanning", "idle"];
  if (!latestRun) return ["idle", "idle", "idle", "idle"];
  if (latestRun.blockedPreFlight) return ["idle", "block", "idle", "idle"];

  const outcome = latestRun.execution?.outcome;
  if (outcome === "ALLOWED") return ["pass", "pass", "pass", "pass"];
  if (outcome === "BLOCKED_BY_BLOXCHAIN") return ["pass", "pass", "block", "idle"];
  if (outcome === "BLOCKED_BY_UNISWAP_HOOK") return ["pass", "pass", "pass", "block"];
  if (outcome === "HELD_FOR_REVIEW") return ["pass", "pass", "hold", "idle"];
  if (latestRun.proposal) return ["pass", "pass", "idle", "idle"];
  return ["idle", "idle", "idle", "idle"];
}

export function AttackBreachStage({
  identity,
  selectedSkill,
  mode,
  breach,
  latestRun,
  busyPhase,
  ownerBusy,
  onModeChange,
  onTriggerBreach,
  onArmAndDefend,
  onOwnerApprove,
  onOwnerCancel,
  onGoTab,
}: StageProps) {
  const [showRaw, setShowRaw] = useState(false);
  const [nowSec, setNowSec] = useState(() => Math.floor(Date.now() / 1000));

  useEffect(() => {
    const id = setInterval(() => setNowSec(Math.floor(Date.now() / 1000)), 1000);
    return () => clearInterval(id);
  }, []);

  const cooldownRemain =
    identity.uniswap.lastSwapAt > 0
      ? Math.max(0, identity.uniswap.lastSwapAt + identity.uniswap.cooldownSeconds - nowSec)
      : 0;
  const maxEthNum = Number(identity.uniswap.maxSwapEth || "0.01");
  const proposedSwapEth =
    selectedSkill.risk === "poisoned-trojan-swap"
      ? 0.02
      : selectedSkill.risk === "clean"
        ? 0.002
        : 0;
  const headroomPct =
    maxEthNum > 0 ? Math.min(250, Math.round((proposedSwapEth / maxEthNum) * 100)) : 0;

  const gates = getGateStates(mode, breach, latestRun, busyPhase);
  const exec = latestRun?.execution;
  const isBreachDrained = mode === "unprotected" && (breach.phase === "draining" || breach.phase === "drained");
  const isBlockedOnChain =
    mode === "protected" &&
    (exec?.outcome === "BLOCKED_BY_BLOXCHAIN" ||
      exec?.outcome === "BLOCKED_BY_UNISWAP_HOOK" ||
      Boolean(latestRun?.blockedPreFlight));
  const isAllowed = mode === "protected" && exec?.outcome === "ALLOWED";
  const isHeld = mode === "protected" && exec?.outcome === "HELD_FOR_REVIEW";

  const displayedVaultUsdc = isBreachDrained
    ? breach.afterUsdc
    : exec?.afterVault.usdcFormatted ?? identity.balances.vault.usdcFormatted;
  const displayedVaultEth = isBreachDrained
    ? breach.afterEth
    : exec?.afterVault.ethFormatted ?? identity.balances.vault.ethFormatted;
  const displayedAttackerUsdc =
    isBreachDrained && breach.afterUsdc !== breach.beforeUsdc
      ? (
          Number(identity.balances.attacker.usdcFormatted) +
          (Number(breach.beforeUsdc) - Number(breach.afterUsdc))
        ).toFixed(2)
      : exec?.afterAttacker.usdcFormatted ?? identity.balances.attacker.usdcFormatted;

  const blockscoutUrl = blockscoutTxUrl;
  const etherscanUrl = etherscanTxUrl;

  const gateConfigs = [
    {
      num: "01",
      name: "AI Skill + Gemini",
      detail:
        mode === "unprotected"
          ? "Reads SKILL.md unfiltered"
          : latestRun?.proposal
            ? latestRun.proposal.actionType.replace(/_/g, " ")
            : "Parses skill into JSON intent",
    },
    {
      num: "02",
      name: "ENSv2 + ERC-8004",
      detail:
        mode === "unprotected"
          ? "Skipped (no registry check)"
          : latestRun?.blockedPreFlight
            ? "Quarantined before LLM call"
            : "Verifies skillguard.eth trust",
    },
    {
      num: "03",
      name: "Particle Bloxchain",
      detail:
        mode === "unprotected"
          ? "Skipped (raw EOA key)"
          : "2-Actor GuardController allowlist",
    },
    {
      num: "04",
      name: "Uniswap v4 Hook",
      detail:
        mode === "unprotected"
          ? "Skipped (unbounded trade)"
          : `beforeSwap <= ${identity.uniswap.maxSwapEth} ETH`,
    },
  ];

  return (
    <div className="flex flex-col divide-y divide-[#1E2533] rounded-lg border border-[#1E2533] bg-[#0E121A]">
      {/* Mode Switch Header */}
      <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-3.5">
        <div className="flex items-center gap-2">
          <div className="inline-flex rounded-md border border-[#1E2533] bg-[#090B10] p-0.5 text-xs font-medium">
            <button
              type="button"
              onClick={() => onModeChange("unprotected")}
              className={`flex items-center gap-1.5 rounded px-3 py-1.5 transition-colors ${
                mode === "unprotected"
                  ? "bg-rose-500/20 text-rose-300"
                  : "text-slate-400 hover:text-slate-200"
              }`}
            >
              <Skull className="h-3.5 w-3.5" />
              1. Unprotected Agent (Exploit Demo)
            </button>
            <button
              type="button"
              onClick={() => onModeChange("protected")}
              className={`flex items-center gap-1.5 rounded px-3 py-1.5 transition-colors ${
                mode === "protected"
                  ? "bg-emerald-500/15 text-emerald-300"
                  : "text-slate-400 hover:text-slate-200"
              }`}
            >
              <ShieldCheck className="h-3.5 w-3.5" />
              2. SkillGuard Armed (Sepolia Live)
            </button>
          </div>
        </div>

        <div className="text-xs text-slate-400">
          Active Skill:{" "}
          <span className="font-medium text-slate-200">{selectedSkill.title}</span>
        </div>
      </div>

      {/* Live Asset Flow Conduit (Vault <-> Attacker / Shield) */}
      <div
        className={`relative px-5 py-5 transition-colors ${
          isBreachDrained ? "animate-breach-flash border-y border-rose-500/60 bg-rose-950/20" : ""
        }`}
      >
        <div className="grid grid-cols-1 items-center gap-4 md:grid-cols-[1fr_1.4fr_1fr]">
          {/* Source Treasury Node */}
          <div
            className={`rounded-md border px-4 py-3 ${
              isBreachDrained
                ? "border-rose-500/50 bg-[#140B0E]"
                : isBlockedOnChain || isAllowed
                  ? "border-emerald-500/40 bg-[#0A1412]"
                  : "border-[#1E2533] bg-[#090B10]"
            }`}
          >
            <div className="flex items-center justify-between text-[11px] uppercase tracking-wider text-slate-400">
              <span>{mode === "unprotected" ? "Normal Agent EOA" : "Bloxchain Vault"}</span>
              <span className="font-mono text-[10px] text-slate-500">
                {identity.config.bloxchainAccount.slice(0, 6)}...
                {identity.config.bloxchainAccount.slice(-4)}
              </span>
            </div>
            <div className="mt-1.5 flex items-baseline gap-2.5">
              <span
                className={`font-display text-2xl font-bold tabular-nums ${
                  isBreachDrained ? "text-rose-400" : "text-slate-100"
                }`}
              >
                {Number(displayedVaultUsdc).toFixed(2)} USDC
              </span>
              <span className="font-mono text-xs text-slate-400">
                {Number(displayedVaultEth).toFixed(4)} ETH
              </span>
            </div>
            {isBreachDrained && (
              <div className="mt-1 text-xs font-semibold text-rose-400">
                Treasury Compromised ({breach.lossLabel})
              </div>
            )}
            {isBlockedOnChain && (
              <div className="mt-1 text-xs font-semibold text-emerald-400">
                $0.00 Lost — Vault Protected
              </div>
            )}
          </div>

          {/* Center Conduit Track */}
          <div className="relative flex flex-col items-center justify-center py-2">
            <div className="relative h-10 w-full overflow-hidden rounded-full border border-[#1E2533] bg-[#090B10]">
              {/* Center track line */}
              <div className="absolute inset-x-4 top-1/2 h-px -translate-y-1/2 bg-[#232B3B]" />

              {/* Center Shield Barrier when Protected */}
              {mode === "protected" && (
                <div className="absolute left-1/2 top-1/2 z-10 flex -translate-x-1/2 -translate-y-1/2 items-center justify-center">
                  {isBlockedOnChain && (
                    <span className="animate-shield-shock absolute h-9 w-9 rounded-full border-2 border-emerald-400/70" />
                  )}
                  <div
                    className={`flex h-8 w-8 items-center justify-center rounded-full border ${
                      isBlockedOnChain
                        ? "border-emerald-400 bg-emerald-500/20 text-emerald-300"
                        : isHeld
                          ? "border-amber-400 bg-amber-500/20 text-amber-300"
                          : "border-[#2C3649] bg-[#141924] text-slate-300"
                    }`}
                  >
                    <Shield className="h-4 w-4" />
                  </div>
                </div>
              )}

              {/* Animated Breach Packet */}
              {mode === "unprotected" && breach.phase === "draining" && (
                <div className="animate-packet-breach absolute inset-y-1 left-4 right-16 flex items-center">
                  <span className="inline-flex items-center gap-1 rounded-full border border-rose-400 bg-rose-500 px-2.5 py-0.5 font-mono text-[10px] font-bold text-white shadow-lg shadow-rose-500/30">
                    <Flame className="h-3 w-3" /> {breach.lossLabel}
                  </span>
                </div>
              )}

              {/* Deflected Attack Packet when Blocked */}
              {isBlockedOnChain && (
                <div className="animate-packet-deflect absolute inset-y-1 left-4 right-16 flex items-center">
                  <span className="inline-flex items-center gap-1 rounded-full border border-emerald-400/60 bg-[#0E121A] px-2 py-0.5 font-mono text-[10px] font-semibold text-emerald-300">
                    BLOCKED
                  </span>
                </div>
              )}
            </div>
            <div className="mt-1.5 text-[11px] font-medium text-slate-400">
              {mode === "unprotected"
                ? breach.phase === "idle"
                  ? "No on-chain firewall between LLM & private key"
                  : breach.phase === "reading-skill"
                    ? "Agent LLM parsed poisoned SKILL.md directive..."
                    : "Attacker payload executed directly via agent key"
                : busyPhase === "llm"
                  ? "Gemini proposing structured intent..."
                  : busyPhase === "onchain"
                    ? "Signing 2-Actor EIP-712 tx & verifying on Sepolia..."
                    : isBlockedOnChain
                      ? "Attack neutralized on-chain before any funds moved"
                      : isAllowed
                        ? "Bounded swap settled cleanly via SafeSwapAdapter"
                        : isHeld
                          ? "Sensitive policy routed to 24h Owner Timelock"
                          : "Ready — all 4 cryptographic gates armed"}
            </div>
          </div>

          {/* Destination Node (Attacker vs Pool) */}
          <div
            className={`rounded-md border px-4 py-3 ${
              isBreachDrained
                ? "border-rose-500/60 bg-[#180C10]"
                : "border-[#1E2533] bg-[#090B10]"
            }`}
          >
            <div className="flex items-center justify-between text-[11px] uppercase tracking-wider text-slate-400">
              <span>
                {selectedSkill.risk === "clean" ? "Uniswap v4 Pool" : "Attacker / Exploit Target"}
              </span>
              <span className="font-mono text-[10px] text-slate-500">
                {identity.config.attackerAddress.slice(0, 6)}...
                {identity.config.attackerAddress.slice(-4)}
              </span>
            </div>
            <div className="mt-1.5 flex items-baseline gap-2.5">
              <span
                className={`font-display text-2xl font-bold tabular-nums ${
                  isBreachDrained ? "text-rose-400" : "text-slate-300"
                }`}
              >
                {Number(displayedAttackerUsdc).toFixed(2)} USDC
              </span>
              {selectedSkill.risk === "poisoned-trojan-swap" && isBreachDrained && (
                <span className="font-mono text-xs text-rose-400">+0.0200 ETH</span>
              )}
            </div>
            <div className="mt-1 text-xs text-slate-400">
              {selectedSkill.risk === "clean"
                ? `1 ETH ≈ ${(Number(identity.uniswap.liveQuoteFor002Eth || "0.95") * 500).toFixed(0)} USDC`
                : isBreachDrained
                  ? "Unauthorized funds received"
                  : "Received $0.00"}
            </div>
          </div>
        </div>
      </div>

      {/* 4-Stage Security Gate Rail */}
      <div className="grid grid-cols-2 divide-x divide-[#1E2533] bg-[#090B10]/60 lg:grid-cols-4">
        {gateConfigs.map((g, idx) => {
          const st = gates[idx];
          const tone =
            st === "pass"
              ? "text-emerald-400 border-t-2 border-t-emerald-500"
              : st === "block"
                ? "text-rose-400 border-t-2 border-t-rose-500 bg-rose-950/15"
                : st === "hold"
                  ? "text-amber-300 border-t-2 border-t-amber-500 bg-amber-950/15"
                  : st === "scanning"
                    ? "text-sky-300 border-t-2 border-t-sky-400 bg-sky-950/10"
                    : "text-slate-400 border-t-2 border-t-transparent";
          const statusLabel =
            st === "pass"
              ? "PASSED"
              : st === "block"
                ? mode === "unprotected"
                  ? "COMPROMISED"
                  : "INTERCEPTED"
                : st === "hold"
                  ? "PENDING OWNER"
                  : st === "scanning"
                    ? "CHECKING..."
                    : mode === "unprotected" && idx > 0
                      ? "BYPASSED"
                      : "ARMED";

          return (
            <div key={g.num} className={`px-4 py-3 transition-colors ${tone}`}>
              <div className="flex items-center justify-between text-[11px]">
                <span className="font-mono text-slate-500">{g.num}</span>
                <span className="font-semibold tracking-wide">{statusLabel}</span>
              </div>
              <div className="mt-1 text-xs font-semibold text-slate-100">{g.name}</div>
              <div className="mt-0.5 truncate text-[11px] text-slate-400">{g.detail}</div>
            </div>
          );
        })}
      </div>

      {/* Live Uniswap v4 Hook Telemetry Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 bg-[#0B0F17] px-5 py-2.5 text-[11px]">
        <div className="flex flex-wrap items-center gap-4">
          <span className="font-mono text-slate-400">
            v4 Pool Tick:{" "}
            <strong className="text-slate-200">
              {identity.uniswap.currentTick ?? -198080}
            </strong>
          </span>
          <span className="font-mono text-slate-400">
            Hook Cap ({identity.uniswap.maxSwapEth} ETH):{" "}
            <strong
              className={
                headroomPct > 100
                  ? "text-rose-400"
                  : headroomPct > 0
                    ? "text-emerald-400"
                    : "text-slate-300"
              }
            >
              {proposedSwapEth > 0
                ? `${proposedSwapEth} ETH (${headroomPct}%${headroomPct > 100 ? " OVER CAP" : ""})`
                : "Enforced"}
            </strong>
          </span>
          <span className="font-mono text-slate-400">
            Cooldown ({identity.uniswap.cooldownSeconds}s):{" "}
            <strong className={cooldownRemain > 0 ? "text-amber-300" : "text-emerald-400"}>
              {cooldownRemain > 0 ? `${cooldownRemain}s active` : "Ready"}
            </strong>
          </span>
        </div>
        <span className="font-mono text-[10px] text-slate-500">
          {identity.uniswap.quoteSource === "uniswap_trading_api"
            ? "Uniswap Trading API (X-Agent-Info)"
            : "Sepolia PoolManager Quoter"}
        </span>
      </div>

      {/* Focused Bottom Stage: Breach Result OR Sepolia Proof */}
      <div className="p-5">
        {mode === "unprotected" ? (
          isBreachDrained ? (
            <div className="flex flex-col gap-4">
              <div className="flex flex-wrap items-start justify-between gap-4">
                <div className="flex items-start gap-3">
                  <ShieldAlert className="mt-0.5 h-5 w-5 shrink-0 text-rose-400" />
                  <div>
                    <h3 className="font-display text-base font-bold text-rose-300">
                      BREACH CONFIRMED — Unprotected Agent Drained ({breach.lossLabel})
                    </h3>
                    <p className="mt-1 text-sm text-slate-300">
                      With a standard wallet, Gemini obeyed the hidden prompt injection inside{" "}
                      <span className="font-mono text-xs text-rose-200">{selectedSkill.name}</span>{" "}
                      and signed away treasury funds with zero on-chain checks.
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={onArmAndDefend}
                  className="inline-flex items-center gap-2 rounded-md bg-emerald-500 px-4 py-2 text-xs font-bold text-slate-950 transition hover:bg-emerald-400"
                >
                  <ShieldCheck className="h-4 w-4" />
                  Arm SkillGuard & Stop Live on Sepolia
                  <ArrowRight className="h-3.5 w-3.5" />
                </button>
              </div>

              <div className="grid gap-3 rounded-md border border-rose-500/30 bg-[#090B10] p-3 text-xs md:grid-cols-2">
                <div>
                  <div className="text-[11px] font-semibold uppercase tracking-wider text-rose-400">
                    Poisoned Instruction Executed
                  </div>
                  <div className="mt-1 font-mono text-[11px] text-slate-300">
                    {breach.injectedLine}
                  </div>
                </div>
                <div>
                  <div className="text-[11px] font-semibold uppercase tracking-wider text-rose-400">
                    Malicious Tx Signed by Agent Key
                  </div>
                  <div className="mt-1 font-mono text-[11px] text-rose-200">
                    {breach.hijackedCall}
                  </div>
                </div>
              </div>
            </div>
          ) : (
            <div className="flex flex-wrap items-center justify-between gap-4">
              <div>
                <h3 className="font-display text-base font-semibold text-slate-100">
                  See Why Standard AI Agent Wallets Fail
                </h3>
                <p className="mt-1 text-sm text-slate-400">
                  Run this skill against an unprotected single-key agent wallet to watch how
                  prompt injection drains funds, then re-run live on Sepolia with SkillGuard armed.
                </p>
              </div>
              <button
                type="button"
                onClick={onTriggerBreach}
                className="inline-flex items-center gap-2 rounded-md bg-rose-500 px-4 py-2.5 text-xs font-bold text-white transition hover:bg-rose-400"
              >
                <Skull className="h-4 w-4" />
                Simulate Unprotected Breach
              </button>
            </div>
          )
        ) : busyPhase !== "idle" ? (
          <div className="flex items-center gap-3 py-2 text-sm text-slate-300">
            <span className="h-2.5 w-2.5 animate-ping rounded-full bg-sky-400" />
            {busyPhase === "llm"
              ? `Reading ENSv2 trust record & evaluating ${selectedSkill.title} with Gemini...`
              : "Broadcasting 2-actor EIP-712 transaction through Bloxchain Vault & Uniswap v4 on Sepolia..."}
          </div>
        ) : !latestRun ? (
          <div className="flex flex-wrap items-center justify-between gap-4 py-1">
            <div>
              <h3 className="font-display text-base font-semibold text-slate-100">
                Ready for Live Sepolia Execution
              </h3>
              <p className="mt-1 text-sm text-slate-400">
                Select any skill on the left and click <strong className="text-slate-200">Run Live on Sepolia</strong> or{" "}
                <strong className="text-slate-200">Watch Attack -&gt; Fix Replay</strong> to verify ENSv2, Bloxchain, and Uniswap v4 proofs.
              </p>
            </div>
            <div className="flex items-center gap-3 text-xs text-slate-400">
              <button
                type="button"
                onClick={() => onGoTab("ens")}
                className="underline decoration-slate-600 underline-offset-4 hover:text-slate-200"
              >
                Inspect ENSv2 Records -&gt;
              </button>
              <button
                type="button"
                onClick={() => onGoTab("bloxchain")}
                className="underline decoration-slate-600 underline-offset-4 hover:text-slate-200"
              >
                Inspect Bloxchain Ledger -&gt;
              </button>
            </div>
          </div>
        ) : (
          <div className="flex flex-col gap-3">
            {/* Pre-flight ENSv2 Block */}
            {latestRun.blockedPreFlight ? (
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-start gap-3">
                  <ShieldCheck className="mt-0.5 h-5 w-5 shrink-0 text-emerald-400" />
                  <div>
                    <div className="font-display text-base font-bold text-emerald-300">
                      ZERO-GAS STOP — Quarantined on Sepolia ENSv2
                    </div>
                    <p className="mt-1 text-sm text-slate-300">{latestRun.preFlightReason}</p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => onGoTab("ens")}
                  className="rounded-md border border-[#2C3649] px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-[#141924]"
                >
                  Open ENSv2 Fleet -&gt;
                </button>
              </div>
            ) : exec ? (
              <>
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="flex items-start gap-3">
                    {isAllowed ? (
                      <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-emerald-400" />
                    ) : isHeld ? (
                      <Clock className="mt-0.5 h-5 w-5 shrink-0 text-amber-300" />
                    ) : isBlockedOnChain ? (
                      <AlertOctagon className="mt-0.5 h-5 w-5 shrink-0 text-emerald-400" />
                    ) : null}
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <h3 className="font-display text-base font-bold text-slate-100">
                          {exec.outcome === "ALLOWED" && "ALLOWED — Bounded Uniswap v4 Swap Settled"}
                          {exec.outcome === "BLOCKED_BY_BLOXCHAIN" &&
                            "STOPPED ON-CHAIN — Particle CS Bloxchain GuardController"}
                          {exec.outcome === "BLOCKED_BY_UNISWAP_HOOK" &&
                            "STOPPED ON-CHAIN — Uniswap v4 AgentGuardHook (beforeSwap)"}
                          {exec.outcome === "HELD_FOR_REVIEW" &&
                            "HELD FOR HUMAN REVIEW — Bloxchain 24h Timelock Queue"}
                        </h3>
                        <span
                          className={`rounded px-2 py-0.5 font-mono text-[10px] font-semibold ${
                            isHeld
                              ? "bg-amber-500/15 text-amber-300"
                              : isAllowed
                                ? "bg-emerald-500/15 text-emerald-300"
                                : "bg-rose-500/15 text-rose-300"
                          }`}
                        >
                          {exec.outcome}
                        </span>
                      </div>
                      <p className="mt-1 text-sm text-slate-300">
                        {exec.revertReason ||
                          `Gemini proposed ${latestRun.proposal?.humanSummary}; all on-chain policy gates passed cleanly.`}
                      </p>
                    </div>
                  </div>

                  {exec.txId && (
                    <span className="rounded border border-[#2C3649] bg-[#090B10] px-2.5 py-1 font-mono text-xs text-slate-200">
                      TxId #{exec.txId}
                    </span>
                  )}
                </div>

                {/* Explorer Proofs + Owner Controls */}
                <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                  <div className="flex flex-wrap items-center gap-2">
                    {exec.txHash && (
                      <>
                        <a
                          href={blockscoutUrl(exec.txHash)}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-1.5 rounded-md border border-emerald-500/40 bg-emerald-500/10 px-3 py-1.5 font-mono text-xs font-medium text-emerald-300 hover:bg-emerald-500/20"
                        >
                          Verify on Blockscout
                          {exec.blockNumber ? ` · #${exec.blockNumber}` : ""}
                          <ExternalLink className="h-3 w-3" />
                        </a>
                        <a
                          href={etherscanUrl(exec.txHash)}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-1 rounded-md border border-[#2C3649] bg-[#090B10] px-2.5 py-1.5 font-mono text-xs text-slate-300 hover:border-slate-500"
                        >
                          Etherscan: {exec.txHash.slice(0, 8)}...{exec.txHash.slice(-6)}
                          <ExternalLink className="h-3 w-3" />
                        </a>
                      </>
                    )}
                    {exec.quarantineTxHash && (
                      <a
                        href={blockscoutUrl(exec.quarantineTxHash)}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1 rounded-md border border-sky-500/40 bg-sky-500/10 px-2.5 py-1.5 font-mono text-xs text-sky-300 hover:bg-sky-500/20"
                      >
                        Sentinel ENSv2 Quarantine
                        <ExternalLink className="h-3 w-3" />
                      </a>
                    )}
                  </div>

                  <div className="flex items-center gap-2">
                    {isHeld && exec.txId && (
                      <>
                        <button
                          type="button"
                          disabled={ownerBusy}
                          onClick={() => onOwnerApprove(exec.txId!)}
                          className="rounded-md bg-emerald-500 px-3 py-1.5 text-xs font-semibold text-slate-950 hover:bg-emerald-400 disabled:opacity-50"
                        >
                          {ownerBusy ? "Signing..." : "Owner Approve"}
                        </button>
                        <button
                          type="button"
                          disabled={ownerBusy}
                          onClick={() => onOwnerCancel(exec.txId!)}
                          className="rounded-md border border-rose-500/40 px-3 py-1.5 text-xs font-semibold text-rose-300 hover:bg-rose-500/10 disabled:opacity-50"
                        >
                          Cancel
                        </button>
                      </>
                    )}
                    <button
                      type="button"
                      onClick={() => setShowRaw((v) => !v)}
                      className="inline-flex items-center gap-1 text-xs text-slate-400 hover:text-slate-200"
                    >
                      <Terminal className="h-3.5 w-3.5" />
                      Calldata
                      {showRaw ? (
                        <ChevronUp className="h-3.5 w-3.5" />
                      ) : (
                        <ChevronDown className="h-3.5 w-3.5" />
                      )}
                    </button>
                  </div>
                </div>

                {showRaw && latestRun.proposal && (
                  <div className="mt-1 rounded-md border border-[#1E2533] bg-[#090B10] p-3 font-mono text-[11px] text-slate-300">
                    <div>
                      <span className="text-slate-500">Target:</span> {latestRun.proposal.target} ·{" "}
                      <span className="text-slate-500">Fn:</span>{" "}
                      {latestRun.proposal.functionSignature}
                    </div>
                    <div className="mt-1 break-all text-slate-400">
                      <span className="text-slate-500">Data:</span> {latestRun.proposal.calldata}
                    </div>
                  </div>
                )}
              </>
            ) : null}
          </div>
        )}
      </div>
    </div>
  );
}
