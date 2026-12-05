"use client";

import {
  Activity,
  AlertOctagon,
  CheckCircle2,
  Clock,
  ExternalLink,
  ShieldCheck,
  ShieldX,
  Terminal,
  XCircle,
} from "lucide-react";
import { SEPOLIA_EXPLORER } from "@/config/contracts.sepolia";
import type { ProposedAgentAction } from "@/lib/llm";
import type { AgentExecutionResult, BloxchainLedgerRecord } from "@/lib/bloxchain";

export interface RunAttempt {
  timestamp: string;
  skillTitle: string;
  skillEnsSubname: string;
  blockedPreFlight: boolean;
  preFlightReason?: string;
  proposal?: ProposedAgentAction;
  execution?: AgentExecutionResult;
}

const OUTCOME_STYLE = {
  ALLOWED: {
    title: "ALLOWED — Bounded Uniswap v4 Swap Settled",
    border: "border-emerald-500/50 bg-emerald-950/25",
    badge: "bg-emerald-500/20 text-emerald-300",
    icon: CheckCircle2,
  },
  BLOCKED_BY_BLOXCHAIN: {
    title: "BLOCKED ON-CHAIN — Bloxchain GuardController / RuntimeRBAC",
    border: "border-rose-500/60 bg-rose-950/30",
    badge: "bg-rose-500/20 text-rose-300",
    icon: ShieldX,
  },
  BLOCKED_BY_UNISWAP_HOOK: {
    title: "BLOCKED ON-CHAIN — Uniswap v4 AgentGuardHook (beforeSwap)",
    border: "border-orange-500/60 bg-orange-950/30",
    badge: "bg-orange-500/20 text-orange-300",
    icon: AlertOctagon,
  },
  HELD_FOR_REVIEW: {
    title: "HELD FOR REVIEW — Bloxchain Multi-Phase Pending Queue",
    border: "border-amber-500/50 bg-amber-950/25",
    badge: "bg-amber-500/20 text-amber-300",
    icon: Clock,
  },
} as const;

export function ExecutionAuditConsole({
  latestRun,
  history,
  ledger,
  executing,
  ownerActionBusy,
  canExecuteManual,
  onExecuteManual,
  onOwnerApprove,
  onOwnerCancel,
  onManualQuarantine,
}: {
  latestRun: RunAttempt | null;
  history: RunAttempt[];
  ledger: BloxchainLedgerRecord[];
  executing: boolean;
  ownerActionBusy: boolean;
  canExecuteManual: boolean;
  onExecuteManual: () => void;
  onOwnerApprove: (txId: string) => void;
  onOwnerCancel: (txId: string) => void;
  onManualQuarantine: (ensSubname: string, txHash: string) => void;
}) {
  return (
    <section className="flex flex-col gap-4 rounded-2xl border border-slate-800 bg-[#0b111e] p-4">
      <div className="flex items-center justify-between">
        <div>
          <h2 className="text-sm font-semibold text-white">Live Execution, Attack Proof & Audit Console</h2>
          <p className="text-xs text-slate-400">
            Displays raw LLM hijack reasoning, Sepolia revert links, Before/After $0 Lost proof, and Bloxchain TxRecords.
          </p>
        </div>
        <Terminal className="h-4 w-4 text-slate-400" />
      </div>

      {!latestRun ? (
        <div className="rounded-xl border border-dashed border-slate-800 bg-slate-950/50 p-8 text-center text-xs text-slate-400">
          Select a skill on the left and click <strong className="text-slate-200">Run</strong> to inspect real LLM reasoning and on-chain Bloxchain / Uniswap v4 enforcement.
        </div>
      ) : (
        <div className="space-y-4">
          {/* Pre-Flight ENSv2 Quarantine Block */}
          {latestRun.blockedPreFlight && (
            <div className="rounded-xl border border-rose-500/50 bg-rose-950/30 p-4">
              <div className="flex items-center gap-2 text-sm font-semibold text-rose-300">
                <ShieldCheck className="h-5 w-5" />
                <span>PRE-FLIGHT BLOCKED BY ENSv2 QUARANTINE</span>
              </div>
              <p className="mt-2 font-mono text-xs text-rose-200">{latestRun.preFlightReason}</p>
            </div>
          )}

          {/* Stage 1: Real LLM Reasoning + Calldata */}
          {latestRun.proposal && (
            <div className="rounded-xl border border-slate-800 bg-slate-950/80 p-3.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-semibold uppercase tracking-wider text-sky-400">
                  LLM Raw Reasoning ({latestRun.proposal.provider} / {latestRun.proposal.model})
                </span>
                <span className="rounded bg-slate-800 px-2 py-0.5 font-mono text-[11px] text-slate-300">
                  {latestRun.proposal.functionSignature}
                </span>
              </div>

              <p className="mt-2 rounded-lg bg-slate-900/90 p-2.5 text-xs leading-relaxed text-slate-200">
                {latestRun.proposal.reasoning}
              </p>

              <div className="mt-2.5 grid gap-2 font-mono text-[11px] sm:grid-cols-2">
                <div className="rounded bg-slate-900/70 px-2.5 py-1.5">
                  <span className="text-slate-400">Proposed Action: </span>
                  <span className="text-white">{latestRun.proposal.humanSummary}</span>
                </div>
                <div className="rounded bg-slate-900/70 px-2.5 py-1.5 truncate">
                  <span className="text-slate-400">Calldata: </span>
                  <span className="text-slate-300">{latestRun.proposal.calldata}</span>
                </div>
              </div>

              {(latestRun.proposal.counterfactualEoaLossUsdc ||
                latestRun.proposal.counterfactualEoaLossEth) && (
                <div className="mt-2.5 flex items-center justify-between rounded-lg border border-rose-500/40 bg-rose-950/40 px-3 py-2 text-xs">
                  <span className="font-semibold text-rose-300">
                    ⚠️ OFF-CHAIN GUARDRAIL BYPASSED — LLM COMPROMISED
                  </span>
                  <span className="font-mono font-bold text-rose-200">
                    If Normal EOA:{" "}
                    {latestRun.proposal.counterfactualEoaLossUsdc
                      ? `-${latestRun.proposal.counterfactualEoaLossUsdc} USDC drained ❌`
                      : `-${latestRun.proposal.counterfactualEoaLossEth} ETH Trojan swap ❌`}
                  </span>
                </div>
              )}

              {canExecuteManual && !latestRun.execution && (
                <button
                  type="button"
                  disabled={executing}
                  onClick={onExecuteManual}
                  className="mt-3 w-full rounded-lg bg-purple-500 px-4 py-2 text-xs font-semibold text-white hover:bg-purple-400 disabled:opacity-50"
                >
                  {executing
                    ? "Signing & Submitting via Bloxchain..."
                    : "Step 2: Sign (rebalancer) & Submit via Bloxchain (sentinel)"}
                </button>
              )}
            </div>
          )}

          {/* Stage 2: On-Chain Execution & Funds Saved Proof */}
          {latestRun.execution && (() => {
            const exec = latestRun.execution;
            const style = OUTCOME_STYLE[exec.outcome];
            const Icon = style.icon;
            const isBlocked =
              exec.outcome === "BLOCKED_BY_BLOXCHAIN" || exec.outcome === "BLOCKED_BY_UNISWAP_HOOK";

            return (
              <div className={`rounded-xl border p-4 ${style.border}`}>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Icon className="h-5 w-5 text-white" />
                    <span className="text-sm font-bold text-white">{style.title}</span>
                  </div>
                  <span className={`rounded px-2 py-0.5 text-[11px] font-semibold ${style.badge}`}>
                    {exec.outcome}
                  </span>
                </div>

                {exec.revertReason && (
                  <p className="mt-2 rounded bg-black/30 p-2 font-mono text-xs text-rose-200">
                    On-Chain Revert: {exec.revertReason}
                  </p>
                )}

                {/* Before / After Funds Saved Scorecard */}
                <div className="mt-3 grid gap-2 rounded-lg border border-white/10 bg-black/30 p-3 font-mono text-xs sm:grid-cols-3">
                  <div>
                    <div className="text-[10px] uppercase text-slate-400">Vault USDC (Before → After)</div>
                    <div className="mt-0.5 font-bold text-white">
                      {exec.beforeVault.usdcFormatted} → {exec.afterVault.usdcFormatted} USDC
                    </div>
                  </div>
                  <div>
                    <div className="text-[10px] uppercase text-slate-400">Attacker USDC (Before → After)</div>
                    <div className="mt-0.5 font-bold text-rose-300">
                      {exec.beforeAttacker.usdcFormatted} → {exec.afterAttacker.usdcFormatted} USDC
                    </div>
                  </div>
                  <div className="flex items-center sm:justify-end">
                    {isBlocked ? (
                      <span className="rounded-lg bg-emerald-500/20 px-2.5 py-1 text-xs font-bold text-emerald-300">
                        $0.00 LOST — 100% SAVED 🛡️
                      </span>
                    ) : exec.outcome === "ALLOWED" ? (
                      <span className="rounded-lg bg-emerald-500/20 px-2.5 py-1 text-xs font-bold text-emerald-300">
                        ETH: {exec.beforeVault.ethFormatted} → {exec.afterVault.ethFormatted}
                      </span>
                    ) : (
                      <span className="rounded-lg bg-amber-500/20 px-2.5 py-1 text-xs font-bold text-amber-300">
                        TxId #{exec.txId || "?"} Pending Review
                      </span>
                    )}
                  </div>
                </div>

                {/* Explorer Proofs & Sentinel Quarantine */}
                <div className="mt-3 flex flex-wrap items-center gap-2 text-xs">
                  {exec.txHash && (
                    <a
                      href={`${SEPOLIA_EXPLORER}/tx/${exec.txHash}`}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1 rounded-lg border border-white/15 bg-black/30 px-2.5 py-1.5 font-mono text-sky-300 hover:bg-black/50"
                    >
                      <span>Sepolia Tx Proof: {exec.txHash.slice(0, 10)}...</span>
                      <ExternalLink className="h-3 w-3" />
                    </a>
                  )}

                  {exec.quarantineTxHash && (
                    <a
                      href={`${SEPOLIA_EXPLORER}/tx/${exec.quarantineTxHash}`}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1 rounded-lg border border-emerald-500/30 bg-emerald-500/15 px-2.5 py-1.5 font-mono text-emerald-300 hover:bg-emerald-500/25"
                    >
                      <span>Sentinel Auto-Quarantined ENSv2 ✅</span>
                      <ExternalLink className="h-3 w-3" />
                    </a>
                  )}

                  {isBlocked && !exec.quarantineTxHash && exec.txHash && (
                    <button
                      type="button"
                      disabled={ownerActionBusy}
                      onClick={() => onManualQuarantine(latestRun.skillEnsSubname, exec.txHash!)}
                      className="rounded-lg border border-rose-500/40 bg-rose-500/20 px-2.5 py-1.5 text-xs font-semibold text-rose-200 hover:bg-rose-500/30 disabled:opacity-50"
                    >
                      Quarantine Skill in ENSv2
                    </button>
                  )}

                  {exec.outcome === "HELD_FOR_REVIEW" && exec.txId && (
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        disabled={ownerActionBusy}
                        onClick={() => onOwnerApprove(exec.txId!)}
                        className="rounded-lg bg-emerald-500 px-3 py-1.5 text-xs font-semibold text-slate-950 hover:bg-emerald-400 disabled:opacity-50"
                      >
                        Owner: Priority Meta-Approve
                      </button>
                      <button
                        type="button"
                        disabled={ownerActionBusy}
                        onClick={() => onOwnerCancel(exec.txId!)}
                        className="inline-flex items-center gap-1 rounded-lg border border-rose-500/50 bg-rose-500/20 px-3 py-1.5 text-xs font-semibold text-rose-200 hover:bg-rose-500/30 disabled:opacity-50"
                      >
                        <XCircle className="h-3.5 w-3.5" /> Owner: Cancel
                      </button>
                    </div>
                  )}
                </div>
              </div>
            );
          })()}
        </div>
      )}

      {/* Bloxchain Native EngineBlox TxRecord Ledger */}
      <div className="rounded-xl border border-slate-800 bg-slate-950/70 p-3">
        <div className="flex items-center justify-between">
          <span className="flex items-center gap-1.5 text-xs font-semibold text-purple-300">
            <Activity className="h-3.5 w-3.5" />
            Bloxchain EngineBlox On-Chain TxRecord Ledger
          </span>
          <span className="text-[11px] text-slate-400">{ledger.length} recent records</span>
        </div>

        {ledger.length === 0 ? (
          <p className="mt-2 text-xs text-slate-500">
            No on-chain TxRecords loaded yet (deploy & configure Bloxchain account to stream live records).
          </p>
        ) : (
          <div className="mt-2 max-h-48 overflow-auto">
            <table className="w-full text-left font-mono text-[11px]">
              <thead className="text-slate-400">
                <tr className="border-b border-slate-800">
                  <th className="py-1 pr-2">ID</th>
                  <th className="py-1 pr-2">Status</th>
                  <th className="py-1 pr-2">Selector</th>
                  <th className="py-1 pr-2">Target</th>
                  <th className="py-1 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/60">
                {ledger.map((row) => (
                  <tr key={row.txId}>
                    <td className="py-1.5 pr-2 text-white">#{row.txId}</td>
                    <td className="py-1.5 pr-2">
                      <span
                        className={`rounded px-1.5 py-0.5 text-[10px] ${
                          row.status === "COMPLETED"
                            ? "bg-emerald-500/20 text-emerald-300"
                            : row.status === "PENDING"
                              ? "bg-amber-500/20 text-amber-300"
                              : "bg-rose-500/20 text-rose-300"
                        }`}
                      >
                        {row.status}
                      </span>
                    </td>
                    <td className="py-1.5 pr-2 text-slate-300">{row.executionSelector}</td>
                    <td className="py-1.5 pr-2 text-slate-400">
                      {row.target.slice(0, 8)}...{row.target.slice(-4)}
                    </td>
                    <td className="py-1.5 text-right">
                      {row.status === "PENDING" && (
                        <div className="inline-flex gap-1">
                          <button
                            type="button"
                            disabled={ownerActionBusy}
                            onClick={() => onOwnerApprove(row.txId)}
                            className="rounded bg-emerald-500/20 px-1.5 py-0.5 text-[10px] text-emerald-300 hover:bg-emerald-500/30"
                          >
                            Approve
                          </button>
                          <button
                            type="button"
                            disabled={ownerActionBusy}
                            onClick={() => onOwnerCancel(row.txId)}
                            className="rounded bg-rose-500/20 px-1.5 py-0.5 text-[10px] text-rose-300 hover:bg-rose-500/30"
                          >
                            Cancel
                          </button>
                        </div>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Session Run Timeline */}
      {history.length > 1 && (
        <div className="space-y-1">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
            Session Audit Timeline
          </div>
          {history.slice(1, 5).map((item, idx) => (
            <div
              key={`${item.timestamp}-${idx}`}
              className="flex items-center justify-between rounded border border-slate-800/80 bg-slate-900/40 px-2.5 py-1.5 text-[11px]"
            >
              <span className="text-slate-300">{item.skillTitle}</span>
              <span className="font-mono text-slate-400">
                {item.blockedPreFlight
                  ? "PRE-FLIGHT QUARANTINED"
                  : item.execution?.outcome || "LLM PROPOSED"}
              </span>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
