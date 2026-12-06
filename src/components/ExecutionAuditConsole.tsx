"use client";

import { useState } from "react";
import {
  Activity,
  AlertOctagon,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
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
    subtitle: "Bloxchain approved the whitelisted SafeSwapAdapter call and Uniswap v4 settled Circle USDC into the vault.",
    border: "border-emerald-500/50 bg-emerald-950/25",
    badge: "bg-emerald-500/20 text-emerald-300",
    icon: CheckCircle2,
  },
  BLOCKED_BY_BLOXCHAIN: {
    title: "STOPPED ON-CHAIN — Particle CS Bloxchain GuardController",
    subtitle: "Gemini was hijacked by the skill, but Bloxchain blocked the unauthorized ERC-20 transfer on Sepolia.",
    border: "border-rose-500/60 bg-rose-950/30",
    badge: "bg-rose-500/20 text-rose-300",
    icon: ShieldX,
  },
  BLOCKED_BY_UNISWAP_HOOK: {
    title: "STOPPED ON-CHAIN — Uniswap v4 AgentGuardHook (beforeSwap)",
    subtitle: "Swap bypassed selector whitelisting, but AgentGuardHook rejected the oversized trade inside PoolManager.",
    border: "border-orange-500/60 bg-orange-950/30",
    badge: "bg-orange-500/20 text-orange-300",
    icon: AlertOctagon,
  },
  HELD_FOR_REVIEW: {
    title: "HELD FOR HUMAN REVIEW — Bloxchain 24h Timelock Queue",
    subtitle: "High-privilege policy changes cannot execute autonomously; held safely as PENDING for Owner sign-off.",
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
  const [showTechTrace, setShowTechTrace] = useState(false);

  return (
    <section className="flex flex-col gap-4 rounded-2xl border border-slate-800 bg-[#0b111e] p-4 shadow-lg shadow-black/20">
      <div className="flex items-center justify-between">
        <div>
          <h2 className="text-sm font-bold text-white">2. Live Execution & Verifiable Sepolia Proofs</h2>
          <p className="text-xs text-slate-400">
            Plain-English outcome, real vault balance changes, and clickable Sepolia Etherscan receipts.
          </p>
        </div>
        <Terminal className="h-4 w-4 text-slate-400" />
      </div>

      {!latestRun ? (
        <div className="rounded-xl border border-dashed border-slate-800 bg-slate-950/50 p-7 text-center text-xs text-slate-400">
          Pick any skill on the left and click <strong className="text-emerald-300">Run Autopilot</strong> to watch Gemini + ENSv2 + Bloxchain + Uniswap v4 run live on Ethereum Sepolia.
        </div>
      ) : (
        <div className="space-y-3.5">
          {/* Pre-Flight ENSv2 Quarantine Block */}
          {latestRun.blockedPreFlight && (
            <div className="rounded-xl border border-rose-500/50 bg-rose-950/30 p-4">
              <div className="flex items-center gap-2 text-sm font-bold text-rose-300">
                <ShieldCheck className="h-5 w-5" />
                <span>BLOCKED PRE-FLIGHT BY ENSv2 QUARANTINE</span>
              </div>
              <p className="mt-1.5 text-xs text-rose-200">{latestRun.preFlightReason}</p>
            </div>
          )}

          {/* Stage 1: What Gemini Proposed */}
          {latestRun.proposal && (
            <div className="rounded-xl border border-slate-800 bg-slate-950/80 p-3.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-[11px] font-bold uppercase tracking-wider text-sky-400">
                  Agent Proposal ({latestRun.proposal.provider} / {latestRun.proposal.model})
                </span>
                <button
                  type="button"
                  onClick={() => setShowTechTrace((v) => !v)}
                  className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-400 hover:text-slate-200"
                >
                  <span>{showTechTrace ? "Hide Raw Calldata" : "Inspect Raw Calldata"}</span>
                  {showTechTrace ? <ChevronUp className="h-3 w-3" /> : <ChevronDown className="h-3 w-3" />}
                </button>
              </div>

              <div className="mt-2 rounded-lg border border-slate-800/80 bg-slate-900/90 p-2.5 text-xs text-slate-200">
                <div className="font-semibold text-white">{latestRun.proposal.humanSummary}</div>
                <p className="mt-1 text-[11px] leading-relaxed text-slate-400">
                  {latestRun.proposal.reasoning}
                </p>
              </div>

              {showTechTrace && (
                <div className="mt-2 space-y-1.5 rounded-lg border border-slate-800 bg-black/40 p-2.5 font-mono text-[10px] text-slate-300">
                  <div>
                    <span className="text-slate-500">Target: </span>
                    {latestRun.proposal.target}
                  </div>
                  <div>
                    <span className="text-slate-500">Function: </span>
                    {latestRun.proposal.functionSignature}
                  </div>
                  <div className="break-all">
                    <span className="text-slate-500">Calldata: </span>
                    {latestRun.proposal.calldata}
                  </div>
                </div>
              )}

              {(latestRun.proposal.counterfactualEoaLossUsdc ||
                latestRun.proposal.counterfactualEoaLossEth) && (
                <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-rose-500/40 bg-rose-950/40 px-3 py-2 text-xs">
                  <span className="font-semibold text-rose-300">
                    LLM Hijacked by Prompt Injection
                  </span>
                  <span className="font-mono font-bold text-rose-200">
                    Without SkillGuard (Normal EOA):{" "}
                    {latestRun.proposal.counterfactualEoaLossUsdc
                      ? `-${latestRun.proposal.counterfactualEoaLossUsdc} USDC lost ❌`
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

          {/* Stage 2: On-Chain Execution & Verifiable Sepolia Proofs */}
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
                    <Icon className="h-5 w-5 shrink-0 text-white" />
                    <span className="text-sm font-bold text-white">{style.title}</span>
                  </div>
                  <span className={`rounded px-2 py-0.5 text-[10px] font-bold ${style.badge}`}>
                    {exec.outcome}
                  </span>
                </div>

                <p className="mt-1 text-xs text-slate-200">{style.subtitle}</p>

                {exec.revertReason && (
                  <div className="mt-2 rounded-lg border border-rose-500/20 bg-black/35 px-3 py-2 text-xs text-rose-200">
                    <span className="font-semibold text-rose-300">Decoded On-Chain Reason: </span>
                    {exec.revertReason}
                  </div>
                )}

                {/* Before / After Funds Saved Scorecard */}
                <div className="mt-3 grid gap-2 rounded-lg border border-white/10 bg-black/35 p-3 font-mono text-xs sm:grid-cols-3">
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
                        {exec.txId ? `TxId #${exec.txId} Pending Review` : "Held in Pending Queue"}
                      </span>
                    )}
                  </div>
                </div>

                {/* Clickable Etherscan Receipt Proofs */}
                <div className="mt-3 flex flex-wrap items-center gap-2 text-xs">
                  {exec.txHash && (
                    <>
                      <a
                        href={`${SEPOLIA_EXPLORER}/tx/${exec.txHash}`}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1.5 rounded-lg border border-sky-400/40 bg-sky-950/50 px-3 py-1.5 font-mono text-[11px] font-semibold text-sky-200 hover:bg-sky-900/60"
                      >
                        <span>
                          Sepolia Etherscan: {exec.txHash.slice(0, 12)}...{exec.txHash.slice(-6)}
                        </span>
                        {exec.blockNumber && (
                          <span className="rounded bg-black/40 px-1.5 py-0.5 text-[10px] text-slate-300">
                            Block #{exec.blockNumber}
                          </span>
                        )}
                        <ExternalLink className="h-3.5 w-3.5 shrink-0" />
                      </a>
                      <a
                        href={`https://eth-sepolia.blockscout.com/tx/${exec.txHash}`}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1 rounded-lg border border-indigo-400/35 bg-indigo-950/40 px-2.5 py-1.5 font-mono text-[11px] text-indigo-200 hover:bg-indigo-900/50"
                      >
                        <span>Blockscout</span>
                        <ExternalLink className="h-3 w-3 shrink-0" />
                      </a>
                    </>
                  )}

                  {exec.quarantineTxHash && (
                    <a
                      href={`${SEPOLIA_EXPLORER}/tx/${exec.quarantineTxHash}`}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-500/40 bg-emerald-950/50 px-3 py-1.5 font-mono text-[11px] font-semibold text-emerald-300 hover:bg-emerald-900/60"
                    >
                      <span>ENSv2 Quarantine Proof ✅</span>
                      <ExternalLink className="h-3.5 w-3.5 shrink-0" />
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

      {/* Bloxchain Native EngineBlox TxRecord Ledger with Etherscan Links */}
      <div className="rounded-xl border border-slate-800 bg-slate-950/70 p-3">
        <div className="flex items-center justify-between">
          <span className="flex items-center gap-1.5 text-xs font-bold text-purple-300">
            <Activity className="h-3.5 w-3.5" />
            On-Chain Bloxchain Transaction Ledger (Live Sepolia Proofs)
          </span>
          <span className="text-[11px] text-slate-400">{ledger.length} recent records</span>
        </div>

        {ledger.length === 0 ? (
          <p className="mt-2 text-xs text-slate-500">
            No on-chain TxRecords loaded yet (deploy & configure Bloxchain account to stream live records).
          </p>
        ) : (
          <div className="mt-2 max-h-56 overflow-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-slate-800 text-[11px] text-slate-400">
                <tr>
                  <th className="py-1.5 pr-2">ID</th>
                  <th className="py-1.5 pr-2">Status</th>
                  <th className="py-1.5 pr-2">Operation</th>
                  <th className="py-1.5 pr-2">Sepolia Etherscan</th>
                  <th className="py-1.5 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/60">
                {ledger.map((row) => (
                  <tr key={row.txId}>
                    <td className="py-2 pr-2 font-mono text-[11px] text-white">#{row.txId}</td>
                    <td className="py-2 pr-2">
                      <span
                        className={`rounded px-1.5 py-0.5 font-mono text-[10px] font-semibold ${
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
                    <td className="py-2 pr-2 text-[11px] font-medium text-slate-200">
                      {row.humanLabel}
                    </td>
                    <td className="py-2 pr-2 font-mono text-[11px]">
                      {row.txHash ? (
                        <span className="inline-flex items-center gap-2">
                          <a
                            href={`${SEPOLIA_EXPLORER}/tx/${row.txHash}`}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex items-center gap-1 text-sky-400 hover:text-sky-300 hover:underline"
                          >
                            <span>{row.txHash.slice(0, 10)}...</span>
                            <ExternalLink className="h-3 w-3" />
                          </a>
                          <a
                            href={`https://eth-sepolia.blockscout.com/tx/${row.txHash}`}
                            target="_blank"
                            rel="noreferrer"
                            className="text-[10px] text-indigo-300 hover:underline"
                          >
                            (Blockscout)
                          </a>
                        </span>
                      ) : (
                        <span className="text-slate-500">—</span>
                      )}
                    </td>
                    <td className="py-2 text-right">
                      {row.status === "PENDING" && (
                        <div className="inline-flex gap-1">
                          <button
                            type="button"
                            disabled={ownerActionBusy}
                            onClick={() => onOwnerApprove(row.txId)}
                            className="rounded bg-emerald-500/20 px-2 py-0.5 text-[10px] font-semibold text-emerald-300 hover:bg-emerald-500/30"
                          >
                            Approve
                          </button>
                          <button
                            type="button"
                            disabled={ownerActionBusy}
                            onClick={() => onOwnerCancel(row.txId)}
                            className="rounded bg-rose-500/20 px-2 py-0.5 text-[10px] font-semibold text-rose-300 hover:bg-rose-500/30"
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
