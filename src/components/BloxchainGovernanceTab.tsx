"use client";

import { ArrowRight, CheckCircle2, Clock, ExternalLink, Shield, XCircle } from "lucide-react";
import {
  blockscoutTxUrl,
  etherscanAddrUrl,
  etherscanTxUrl,
  type FullIdentityResponse,
} from "@/lib/types";

export function BloxchainGovernanceTab({
  identity,
  ownerBusy,
  onOwnerApprove,
  onOwnerCancel,
}: {
  identity: FullIdentityResponse;
  ownerBusy: boolean;
  onOwnerApprove: (txId: string) => void;
  onOwnerCancel: (txId: string) => void;
}) {
  const { bloxchain, config, uniswap } = identity;
  const addrUrl = etherscanAddrUrl;
  const etherscanTx = etherscanTxUrl;
  const blockscoutTx = blockscoutTxUrl;

  const pendingTxs = bloxchain.ledger.filter((r) => r.status === "PENDING");

  return (
    <div className="flex flex-col gap-5">
      {/* Bloxchain State Machine & 2-Actor Diagram */}
      <div className="rounded-lg border border-[#1E2533] bg-[#0E121A] p-5">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#1E2533] pb-4">
          <div>
            <h2 className="font-display text-base font-bold text-slate-100">
              Particle CS Bloxchain — Governed Smart Vault ({bloxchain.accountAddress})
            </h2>
            <p className="mt-0.5 text-xs text-slate-400">
              No single hot key can move funds. RuntimeRBAC + GuardController + SecureOwnable
              enforce multi-actor EIP-712 transitions and 24h Timelocks on-chain.
            </p>
          </div>
          <a
            href={addrUrl(bloxchain.accountAddress)}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1 rounded border border-[#2C3649] bg-[#090B10] px-3 py-1.5 font-mono text-xs text-slate-300 hover:border-slate-500"
          >
            Inspect Vault on Sepolia
            <ExternalLink className="h-3 w-3" />
          </a>
        </div>

        {/* 3-Step Multi-Actor Meta-Tx Pipeline */}
        <div className="mt-4 grid gap-3 md:grid-cols-3">
          <div className="rounded border border-[#1E2533] bg-[#090B10] p-3.5 text-xs">
            <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
              Actor 1 · Signer (RuntimeRBAC)
            </div>
            <div className="mt-1 font-mono font-semibold text-slate-100">
              {config.agentEnsName}
            </div>
            <div className="mt-1 text-slate-400">
              Signs EIP-712 Meta-Transaction request. Holds{" "}
              <span className="font-mono text-emerald-400">
                {bloxchain.agentHasRole ? "AGENT_ROLE ✅" : "UNASSIGNED"}
              </span>
              .
            </div>
          </div>

          <div className="rounded border border-[#1E2533] bg-[#090B10] p-3.5 text-xs">
            <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
              Actor 2 · Broadcaster (Sentinel)
            </div>
            <div className="mt-1 font-mono font-semibold text-slate-100">
              {config.sentinelEnsName}
            </div>
            <div className="mt-1 text-slate-400">
              Calls <span className="font-mono">requestAndApproveExecution</span> on BasicAccount.
              Pays gas; cannot bypass GuardController.
            </div>
          </div>

          <div className="rounded border border-[#1E2533] bg-[#090B10] p-3.5 text-xs">
            <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
              GuardController Policy Firewall
            </div>
            <div className="mt-1 font-mono font-semibold text-emerald-300">
              Deny-by-Default Active
            </div>
            <div className="mt-1 space-y-1 text-slate-400">
              <div className="flex items-center justify-between">
                <span>SafeSwapAdapter.swap</span>
                <span className="text-emerald-400">
                  {bloxchain.swapWhitelisted ? "ALLOWED ✅" : "BLOCKED"}
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span>AgentGuardHook.setPolicy</span>
                <span className="text-amber-300">
                  {bloxchain.policyWhitelisted ? "24H TIMELOCK ⏳" : "BLOCKED"}
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span>ERC20.transfer (Drain)</span>
                <span className="text-rose-400">
                  {bloxchain.erc20TransferWhitelisted ? "ALLOWED" : "BLOCKED ❌"}
                </span>
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Pending Owner Governance Queue */}
      {pendingTxs.length > 0 && (
        <div className="rounded-lg border border-amber-500/40 bg-amber-950/15 p-4">
          <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-amber-300">
            <Clock className="h-4 w-4" />
            Pending Owner Approvals ({pendingTxs.length}) — SecureOwnable Timelock
          </div>
          <div className="mt-3 divide-y divide-amber-500/20">
            {pendingTxs.map((tx) => (
              <div
                key={tx.txId}
                className="flex flex-wrap items-center justify-between gap-3 py-2.5 text-xs"
              >
                <div className="flex items-center gap-3">
                  <span className="rounded bg-amber-500/20 px-2 py-0.5 font-mono font-semibold text-amber-200">
                    TxId #{tx.txId}
                  </span>
                  <span className="font-medium text-slate-100">{tx.humanLabel}</span>
                  {tx.txHash && (
                    <a
                      href={blockscoutTx(tx.txHash)}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1 font-mono text-sky-300 hover:underline"
                    >
                      Blockscout <ExternalLink className="h-3 w-3" />
                    </a>
                  )}
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={ownerBusy}
                    onClick={() => onOwnerApprove(tx.txId)}
                    className="rounded bg-emerald-500 px-3 py-1.5 font-semibold text-slate-950 hover:bg-emerald-400 disabled:opacity-50"
                  >
                    Priority Meta-Approve
                  </button>
                  <button
                    type="button"
                    disabled={ownerBusy}
                    onClick={() => onOwnerCancel(tx.txId)}
                    className="rounded border border-rose-500/40 px-3 py-1.5 font-semibold text-rose-300 hover:bg-rose-500/10 disabled:opacity-50"
                  >
                    Cancel Proposal
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Full EngineBlox Ledger Table */}
      <div className="rounded-lg border border-[#1E2533] bg-[#0E121A]">
        <div className="flex items-center justify-between border-b border-[#1E2533] px-4 py-3 text-xs">
          <div className="flex items-center gap-2 font-semibold text-slate-100">
            <Shield className="h-4 w-4 text-emerald-400" />
            On-Chain EngineBlox Audit Ledger (Ethereum Sepolia)
          </div>
          <span className="text-slate-400">
            Uniswap Hook Cap:{" "}
            <span className="font-mono text-slate-200">
              {uniswap.maxSwapEth} ETH / {uniswap.cooldownSeconds}s
            </span>
          </span>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-[#1E2533] bg-[#090B10]/60 text-[11px] uppercase tracking-wider text-slate-400">
              <tr>
                <th className="px-4 py-2.5">TxId</th>
                <th className="px-4 py-2.5">Status</th>
                <th className="px-4 py-2.5">Operation</th>
                <th className="px-4 py-2.5">Explorer Proofs</th>
                <th className="px-4 py-2.5 text-right">Owner Governance</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#1E2533]/70">
              {bloxchain.ledger.map((row) => (
                <tr key={row.txId} className="hover:bg-[#141924]/50">
                  <td className="px-4 py-2.5 font-mono text-slate-200">#{row.txId}</td>
                  <td className="px-4 py-2.5">
                    <span
                      className={`inline-flex items-center gap-1 rounded px-2 py-0.5 font-mono text-[10px] font-semibold ${
                        row.status === "COMPLETED"
                          ? "bg-emerald-500/15 text-emerald-300"
                          : row.status === "PENDING"
                            ? "bg-amber-500/15 text-amber-300"
                            : "bg-rose-500/15 text-rose-300"
                      }`}
                    >
                      {row.status === "COMPLETED" && <CheckCircle2 className="h-3 w-3" />}
                      {row.status === "PENDING" && <Clock className="h-3 w-3" />}
                      {row.status !== "COMPLETED" && row.status !== "PENDING" && (
                        <XCircle className="h-3 w-3" />
                      )}
                      {row.status}
                    </span>
                  </td>
                  <td className="px-4 py-2.5 font-medium text-slate-200">{row.humanLabel}</td>
                  <td className="px-4 py-2.5 font-mono">
                    {row.txHash ? (
                      <div className="flex items-center gap-2.5">
                        <a
                          href={etherscanTx(row.txHash)}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-1 text-sky-300 hover:underline"
                        >
                          {row.txHash.slice(0, 8)}...{row.txHash.slice(-6)}
                          <ExternalLink className="h-3 w-3" />
                        </a>
                        <a
                          href={blockscoutTx(row.txHash)}
                          target="_blank"
                          rel="noreferrer"
                          className="text-slate-400 hover:text-slate-200"
                        >
                          (Blockscout)
                        </a>
                        {row.blockNumber && (
                          <span className="text-[10px] text-slate-500">#{row.blockNumber}</span>
                        )}
                      </div>
                    ) : (
                      <span className="text-slate-500">Executed via Vault</span>
                    )}
                  </td>
                  <td className="px-4 py-2.5 text-right">
                    {row.status === "PENDING" ? (
                      <div className="inline-flex items-center gap-2">
                        <button
                          type="button"
                          disabled={ownerBusy}
                          onClick={() => onOwnerApprove(row.txId)}
                          className="rounded bg-emerald-500 px-2.5 py-1 text-[11px] font-semibold text-slate-950 hover:bg-emerald-400 disabled:opacity-50"
                        >
                          Approve
                        </button>
                        <button
                          type="button"
                          disabled={ownerBusy}
                          onClick={() => onOwnerCancel(row.txId)}
                          className="rounded border border-rose-500/40 px-2.5 py-1 text-[11px] font-semibold text-rose-300 hover:bg-rose-500/10 disabled:opacity-50"
                        >
                          Cancel
                        </button>
                      </div>
                    ) : (
                      <span className="text-slate-600">—</span>
                    )}
                  </td>
                </tr>
              ))}
              {bloxchain.ledger.length === 0 && (
                <tr>
                  <td colSpan={5} className="px-4 py-6 text-center text-slate-500">
                    No EngineBlox transactions recorded yet.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
