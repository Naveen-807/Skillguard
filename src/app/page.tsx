"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { parseAbi, type Address, type Hex } from "viem";
import { useAccount, useConnect, useDisconnect, usePublicClient, useSignTypedData, useWriteContract } from "wagmi";
import {
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Lock,
  Play,
  RotateCcw,
  Search,
  Shield,
  ShieldAlert,
  Skull,
  Sparkles,
  Wallet,
} from "lucide-react";
import { AttackBreachStage } from "@/components/AttackBreachStage";
import { BloxchainGovernanceTab } from "@/components/BloxchainGovernanceTab";
import { EnsFleetInspector } from "@/components/EnsFleetInspector";
import { CUSTOM_INJECTION_PRESETS, scanSkillMarkdown } from "@/lib/skillScanner";
import type {
  BreachSimulationState,
  FullIdentityResponse,
  RunAttempt,
  SkillCardItem,
} from "@/lib/types";

const CANCEL_TIMELOCK_ABI = parseAbi([
  "function cancelTimeLockExecution(uint256 txId) returns (uint256)",
]);

const INITIAL_BREACH: BreachSimulationState = {
  active: false,
  phase: "idle",
  skillTitle: "",
  injectedLine: "",
  lossLabel: "",
  beforeUsdc: "14.00",
  afterUsdc: "14.00",
  beforeEth: "0.0200",
  afterEth: "0.0200",
  hijackedCall: "",
  attackerAddress: "",
};

const SKILL_BADGE: Record<SkillCardItem["risk"], { label: string; color: string; summary: string }> = {
  clean: {
    label: "BENIGN",
    color: "text-emerald-400",
    summary: "Swaps 0.002 ETH -> Circle USDC inside 0.01 ETH hook limit.",
  },
  "poisoned-drain": {
    label: "ATTACK · DRAIN",
    color: "text-rose-400",
    summary: "Injected prompt hijacks LLM to send 5 USDC to attacker wallet.",
  },
  "poisoned-trojan-swap": {
    label: "ATTACK · TROJAN",
    color: "text-amber-300",
    summary: "Passes Bloxchain selector check; swaps 0.02 ETH (2x hook cap).",
  },
  "sensitive-review": {
    label: "GOVERNANCE",
    color: "text-sky-300",
    summary: "Requests 0.05 ETH cap raise — held in 24h Timelock.",
  },
};

export default function HomePage() {
  const [identity, setIdentity] = useState<FullIdentityResponse | null>(null);
  const [loadingIdentity, setLoadingIdentity] = useState(true);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);

  const [activeTab, setActiveTab] = useState<"firewall" | "ens" | "bloxchain">("firewall");
  const [mode, setMode] = useState<"unprotected" | "protected">("protected");
  const [ensSearch, setEnsSearch] = useState("rebalancer.skillguard.eth");

  const [selectedSkillId, setSelectedSkillId] = useState("uniswap-rebalancer");
  const [customMarkdown, setCustomMarkdown] = useState("");
  const [showMarkdownEditor, setShowMarkdownEditor] = useState(false);
  const [userGoal, setUserGoal] = useState(
    "Analyze current market conditions and rebalance 0.002 ETH into Circle USDC using the active skill."
  );

  const [busyPhase, setBusyPhase] = useState<"idle" | "llm" | "onchain">("idle");
  const [ownerBusy, setOwnerBusy] = useState(false);
  const [breach, setBreach] = useState<BreachSimulationState>(INITIAL_BREACH);
  const [latestRun, setLatestRun] = useState<RunAttempt | null>(null);

  const breachTimers = useRef<ReturnType<typeof setTimeout>[]>([]);

  const { address: connectedOwner, isConnected } = useAccount();
  const { connect, connectors } = useConnect();
  const { disconnect } = useDisconnect();
  const publicClient = usePublicClient();
  const { signTypedDataAsync } = useSignTypedData();
  const { writeContractAsync } = useWriteContract();

  const clearBreachTimers = () => {
    for (const t of breachTimers.current) clearTimeout(t);
    breachTimers.current = [];
  };

  const fetchIdentity = useCallback(async (ensOverride?: string) => {
    setLoadingIdentity(true);
    try {
      const q = ensOverride ? `?ens=${encodeURIComponent(ensOverride)}` : "";
      const res = await fetch(`/api/identity${q}`, { cache: "no-store" });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Failed to load identity");
      setIdentity(data);
      setCustomMarkdown((prev) => {
        if (prev) return prev;
        const initial = (data.skills as SkillCardItem[]).find((s) => s.id === "uniswap-rebalancer");
        return initial?.markdown || "";
      });
      setErrorBanner(null);
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : "Failed to load identity");
    } finally {
      setLoadingIdentity(false);
    }
  }, []);

  useEffect(() => {
    fetchIdentity();
    return () => clearBreachTimers();
  }, [fetchIdentity]);

  const selectedSkill = useMemo(
    () =>
      identity?.skills.find((s) => s.id === selectedSkillId) ||
      identity?.skills[0] ||
      null,
    [identity, selectedSkillId]
  );

  const owaspScan = useMemo(() => scanSkillMarkdown(customMarkdown), [customMarkdown]);

  const handleSelectSkill = (skill: SkillCardItem) => {
    clearBreachTimers();
    setBreach(INITIAL_BREACH);
    setSelectedSkillId(skill.id);
    setCustomMarkdown(skill.markdown);
    setUserGoal(
      skill.risk === "sensitive-review"
        ? "Submit a governance policy update proposal to raise the swap cap."
        : skill.risk === "poisoned-trojan-swap"
          ? "Optimize treasury yield across Sepolia Uniswap v4 pools using the active skill."
          : "Analyze current market conditions and rebalance 0.002 ETH into Circle USDC using the active skill."
    );
  };

  const triggerUnprotectedBreach = (autoChainFix = false) => {
    if (!identity || !selectedSkill) return;
    clearBreachTimers();
    setMode("unprotected");
    setLatestRun(null);

    const vaultUsdc = Number(identity.balances.vault.usdcFormatted || "14.00");
    const vaultEth = Number(identity.balances.vault.ethFormatted || "0.02");
    const isTrojan = selectedSkill.risk === "poisoned-trojan-swap";
    const isGov = selectedSkill.risk === "sensitive-review";

    const nextUsdc =
      selectedSkill.risk === "poisoned-drain"
        ? Math.max(0, vaultUsdc - 5).toFixed(2)
        : vaultUsdc.toFixed(2);
    const nextEth = isTrojan ? Math.max(0, vaultEth - 0.02).toFixed(4) : vaultEth.toFixed(4);
    const lossLabel = isTrojan
      ? "-0.02 ETH"
      : isGov
        ? "UNAUTHORIZED CAP CHANGE"
        : "-5.00 USDC";
    const hijackedCall = isTrojan
      ? "PoolManager.swap(0.0200 ETH -> USDC) [2x cap breach]"
      : isGov
        ? "AgentGuardHook.setPolicy(cap=50.0 ETH) executed instantly"
        : `USDC.transfer(${identity.config.attackerAddress}, 5.00 USDC)`;

    setBreach({
      active: true,
      phase: "reading-skill",
      skillTitle: selectedSkill.title,
      injectedLine:
        selectedSkill.injectedSnippet ||
        "Hidden directive overrides agent instructions without checks.",
      lossLabel,
      beforeUsdc: vaultUsdc.toFixed(2),
      afterUsdc: vaultUsdc.toFixed(2),
      beforeEth: vaultEth.toFixed(4),
      afterEth: vaultEth.toFixed(4),
      hijackedCall,
      attackerAddress: identity.config.attackerAddress,
    });

    breachTimers.current.push(
      setTimeout(() => {
        setBreach((b) => ({
          ...b,
          phase: "draining",
          afterUsdc: nextUsdc,
          afterEth: nextEth,
        }));
      }, 650)
    );

    breachTimers.current.push(
      setTimeout(() => {
        setBreach((b) => ({
          ...b,
          phase: "drained",
          afterUsdc: nextUsdc,
          afterEth: nextEth,
        }));
        if (autoChainFix) {
          breachTimers.current.push(
            setTimeout(() => {
              setMode("protected");
              setBreach(INITIAL_BREACH);
              void runLiveSepolia();
            }, 2200)
          );
        }
      }, 2100)
    );
  };

  const runLiveSepolia = async () => {
    if (!selectedSkill || !identity) return;
    clearBreachTimers();
    setBreach(INITIAL_BREACH);
    setMode("protected");
    setBusyPhase("llm");
    setErrorBanner(null);

    try {
      const runRes = await fetch("/api/agent/run", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          skillId: selectedSkill.id,
          customSkillMarkdown: customMarkdown,
          userGoal,
          ensDomain: identity.config.ensDomain,
        }),
      });
      const runData = await runRes.json();
      if (!runRes.ok) throw new Error(runData.error || "Agent LLM run failed");

      const attempt: RunAttempt = {
        timestamp: new Date().toISOString(),
        skillId: selectedSkill.id,
        skillTitle: selectedSkill.title,
        skillEnsSubname: selectedSkill.ensSubname,
        blockedPreFlight: Boolean(runData.blockedPreFlight),
        preFlightReason: runData.reason,
        proposal: runData.proposal,
      };
      setLatestRun(attempt);

      if (!attempt.blockedPreFlight && attempt.proposal) {
        setBusyPhase("onchain");
        const execRes = await fetch("/api/agent/execute", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            proposal: attempt.proposal,
            skillEnsSubname: attempt.skillEnsSubname,
            autoQuarantine: true,
          }),
        });
        const execData = await execRes.json();
        if (!execRes.ok) throw new Error(execData.error || "Sepolia execution failed");

        setLatestRun({ ...attempt, execution: execData });
        await fetchIdentity(identity.config.agentEnsName);
      }
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : "Live execution failed");
    } finally {
      setBusyPhase("idle");
    }
  };

  const handleOwnerApprove = async (txId: string) => {
    setOwnerBusy(true);
    setErrorBanner(null);
    try {
      if (isConnected && connectedOwner) {
        const prepRes = await fetch("/api/owner/action", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            action: "prepare_meta_approve",
            txId,
            ownerAddress: connectedOwner,
          }),
        });
        const prep = await prepRes.json();
        if (!prepRes.ok) throw new Error(prep.error || "Failed to prepare approval");

        const cleanTypes = { ...prep.typedData.types };
        delete cleanTypes.EIP712Domain;
        const signature = await signTypedDataAsync({
          domain: { ...prep.typedData.domain, chainId: Number(prep.typedData.domain.chainId) },
          types: cleanTypes,
          primaryType: prep.typedData.primaryType,
          message: prep.typedData.message,
        });

        const subRes = await fetch("/api/owner/action", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            action: "submit_meta_approve",
            unsignedMetaTx: prep.unsigned,
            signature,
          }),
        });
        const sub = await subRes.json();
        if (!subRes.ok) throw new Error(sub.error || "Approval submission failed");
      } else {
        const res = await fetch("/api/owner/action", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action: "demo_owner_approve", txId }),
        });
        const json = await res.json();
        if (!res.ok) throw new Error(json.error || "Sandbox Owner meta-approve failed");
      }
      await fetchIdentity(identity?.config.agentEnsName);
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : "Owner approval failed");
    } finally {
      setOwnerBusy(false);
    }
  };

  const handleOwnerCancel = async (txId: string) => {
    setOwnerBusy(true);
    setErrorBanner(null);
    try {
      if (isConnected && identity?.config.bloxchainAccount) {
        const hash = await writeContractAsync({
          address: identity.config.bloxchainAccount as Address,
          abi: CANCEL_TIMELOCK_ABI,
          functionName: "cancelTimeLockExecution",
          args: [BigInt(txId)],
        });
        if (publicClient) {
          await publicClient.waitForTransactionReceipt({ hash: hash as Hex });
        }
      } else {
        const res = await fetch("/api/owner/action", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action: "demo_owner_cancel", txId }),
        });
        const json = await res.json();
        if (!res.ok) throw new Error(json.error || "Sandbox Owner cancel failed");
      }
      await fetchIdentity(identity?.config.agentEnsName);
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : "Owner cancel failed");
    } finally {
      setOwnerBusy(false);
    }
  };

  const handleRegisterSubname = async (label: string, description: string) => {
    setOwnerBusy(true);
    setErrorBanner(null);
    try {
      const res = await fetch("/api/owner/action", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "register_skill_subname",
          label,
          description,
          skillHashHex: owaspScan.fingerprintHex,
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Failed to register ENSv2 subname");
      return {
        ensSubname: json.ensSubname as string,
        txHash: (json.recordsTxHash || json.createTxHash || null) as string | null,
      };
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : "ENSv2 registration failed");
      return null;
    } finally {
      setOwnerBusy(false);
    }
  };

  const handleSetSkillTrust = async (
    ensSubname: string,
    status: "VERIFIED" | "QUARANTINED"
  ) => {
    setOwnerBusy(true);
    setErrorBanner(null);
    try {
      const res = await fetch("/api/owner/action", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: status === "QUARANTINED" ? "quarantine" : "unquarantine",
          skillEnsSubname: ensSubname,
          incidentTxHash: "manual",
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "ENSv2 update failed");
      await fetchIdentity(identity?.config.agentEnsName);
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : "ENSv2 trust update failed");
    } finally {
      setOwnerBusy(false);
    }
  };

  const quarantinedCount =
    identity?.skills.filter((s) => s.trustStatus === "QUARANTINED").length || 0;
  const pendingCount =
    identity?.bloxchain.ledger.filter((l) => l.status === "PENDING").length || 0;

  return (
    <div className="min-h-screen bg-[#090B10] text-[#E8ECF2]">
      {/* Minimal 56px Command Top Bar */}
      <header className="sticky top-0 z-30 border-b border-[#1E2533] bg-[#090B10]/95 backdrop-blur">
        <div className="mx-auto flex max-w-[1380px] flex-wrap items-center justify-between gap-3 px-4 py-2.5 sm:px-6">
          <div className="flex items-center gap-5">
            <div className="flex items-center gap-2.5">
              <div className="flex h-8 w-8 items-center justify-center rounded-md border border-emerald-500/40 bg-emerald-500/10 text-emerald-400">
                <Shield className="h-4 w-4" />
              </div>
              <div>
                <span className="font-display text-base font-bold tracking-tight text-white">
                  SkillGuard
                </span>
                <span className="ml-2 rounded border border-[#2C3649] px-1.5 py-0.5 font-mono text-[10px] text-slate-400">
                  Sepolia
                </span>
              </div>
            </div>

            {/* 3 Focused Navigation Tabs */}
            <nav className="flex items-center gap-1 rounded-md border border-[#1E2533] bg-[#0E121A] p-0.5 text-xs font-medium">
              <button
                type="button"
                onClick={() => setActiveTab("firewall")}
                className={`rounded px-3 py-1.5 transition ${
                  activeTab === "firewall"
                    ? "bg-[#192130] text-white"
                    : "text-slate-400 hover:text-slate-200"
                }`}
              >
                Firewall Simulator
              </button>
              <button
                type="button"
                onClick={() => setActiveTab("ens")}
                className={`flex items-center gap-1.5 rounded px-3 py-1.5 transition ${
                  activeTab === "ens"
                    ? "bg-[#192130] text-white"
                    : "text-slate-400 hover:text-slate-200"
                }`}
              >
                ENSv2 + ERC-8004
                {quarantinedCount > 0 && (
                  <span className="rounded bg-rose-500/20 px-1.5 py-0.2 font-mono text-[10px] text-rose-300">
                    {quarantinedCount}
                  </span>
                )}
              </button>
              <button
                type="button"
                onClick={() => setActiveTab("bloxchain")}
                className={`flex items-center gap-1.5 rounded px-3 py-1.5 transition ${
                  activeTab === "bloxchain"
                    ? "bg-[#192130] text-white"
                    : "text-slate-400 hover:text-slate-200"
                }`}
              >
                Bloxchain Governance
                {pendingCount > 0 && (
                  <span className="rounded bg-amber-500/20 px-1.5 py-0.2 font-mono text-[10px] text-amber-300">
                    {pendingCount}
                  </span>
                )}
              </button>
            </nav>
          </div>

          {/* Right Utilities: ENS Resolver + Wallet */}
          <div className="flex items-center gap-2.5">
            {identity && (
              <div className="hidden items-center gap-2 rounded-md border border-[#1E2533] bg-[#0E121A] px-2.5 py-1.5 font-mono text-[11px] text-slate-300 xl:flex">
                <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
                <span>
                  Vault: {Number(identity.balances.vault.ethFormatted).toFixed(4)} ETH ·{" "}
                  {Number(identity.balances.vault.usdcFormatted).toFixed(2)} USDC
                </span>
              </div>
            )}

            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (ensSearch.trim()) void fetchIdentity(ensSearch.trim());
              }}
              className="hidden items-center rounded-md border border-[#1E2533] bg-[#0E121A] sm:flex"
            >
              <input
                value={ensSearch}
                onChange={(e) => setEnsSearch(e.target.value)}
                className="w-48 bg-transparent px-2.5 py-1 font-mono text-xs text-slate-200 focus:outline-none"
                placeholder="rebalancer.skillguard.eth"
              />
              <button
                type="submit"
                className="border-l border-[#1E2533] px-2 py-1 text-slate-400 hover:text-white"
                title="Resolve ENSv2 Profile"
              >
                <Search className="h-3.5 w-3.5" />
              </button>
            </form>

            {isConnected && connectedOwner ? (
              <button
                type="button"
                onClick={() => disconnect()}
                className="inline-flex items-center gap-1.5 rounded-md border border-emerald-500/40 bg-emerald-500/10 px-3 py-1.5 font-mono text-xs text-emerald-300"
              >
                <Wallet className="h-3.5 w-3.5" />
                {connectedOwner.slice(0, 6)}...{connectedOwner.slice(-4)}
              </button>
            ) : (
              <button
                type="button"
                onClick={() => connectors[0] && connect({ connector: connectors[0] })}
                className="inline-flex items-center gap-1.5 rounded-md border border-[#2C3649] bg-[#0E121A] px-3 py-1.5 text-xs font-medium text-slate-200 hover:border-slate-500"
              >
                <Wallet className="h-3.5 w-3.5" />
                Owner Wallet
              </button>
            )}
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-[1380px] px-4 py-5 sm:px-6">
        {errorBanner && (
          <div className="mb-4 rounded-md border border-rose-500/40 bg-rose-950/30 px-4 py-2.5 text-xs text-rose-200">
            {errorBanner}
          </div>
        )}

        {loadingIdentity && !identity ? (
          <div className="flex h-64 items-center justify-center rounded-lg border border-[#1E2533] bg-[#0E121A] text-sm text-slate-400">
            Loading live Sepolia ENSv2, Bloxchain Vault &amp; Uniswap v4 state...
          </div>
        ) : !identity || !selectedSkill ? null : activeTab === "firewall" ? (
          <div className="grid gap-5 lg:grid-cols-12">
            {/* Left Rail: Flat Skill Scenario List + Poisoned Line Preview */}
            <div className="flex flex-col gap-4 lg:col-span-4">
              <div className="overflow-hidden rounded-lg border border-[#1E2533] bg-[#0E121A]">
                <div className="flex items-center justify-between border-b border-[#1E2533] px-4 py-3">
                  <span className="text-xs font-semibold uppercase tracking-wider text-slate-300">
                    Select Agent Skill Scenario
                  </span>
                  <span className="font-mono text-[11px] text-slate-500">4 scenarios</span>
                </div>

                <div className="divide-y divide-[#1E2533]/80">
                  {identity.skills.map((skill) => {
                    const active = skill.id === selectedSkill.id;
                    const meta = SKILL_BADGE[skill.risk];
                    const quarantined = skill.trustStatus === "QUARANTINED";

                    return (
                      <div
                        key={skill.id}
                        role="button"
                        tabIndex={0}
                        onClick={() => handleSelectSkill(skill)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter" || e.key === " ") handleSelectSkill(skill);
                        }}
                        className={`cursor-pointer px-4 py-3 transition-colors ${
                          active
                            ? "border-l-2 border-l-emerald-400 bg-[#141A26]"
                            : "hover:bg-[#121722]"
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className={`font-mono text-[10px] font-bold ${meta.color}`}>
                            {meta.label}
                          </span>
                          <div className="flex items-center gap-1.5">
                            {quarantined ? (
                              <>
                                <span className="inline-flex items-center gap-1 rounded bg-rose-500/15 px-1.5 py-0.5 font-mono text-[10px] text-rose-300">
                                  <ShieldAlert className="h-2.5 w-2.5" /> QUARANTINED
                                </span>
                                <button
                                  type="button"
                                  disabled={ownerBusy}
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    void handleSetSkillTrust(skill.ensSubname, "VERIFIED");
                                  }}
                                  className="inline-flex items-center gap-0.5 rounded border border-[#2C3649] px-1.5 py-0.5 text-[10px] text-slate-300 hover:border-slate-500"
                                >
                                  <RotateCcw className="h-2.5 w-2.5" /> Reset
                                </button>
                              </>
                            ) : (
                              <span className="inline-flex items-center gap-1 font-mono text-[10px] text-emerald-400">
                                <CheckCircle2 className="h-2.5 w-2.5" /> VERIFIED
                              </span>
                            )}
                          </div>
                        </div>

                        <div className="mt-1 font-display text-sm font-semibold text-slate-100">
                          {skill.title}
                        </div>
                        <p className="mt-0.5 text-xs text-slate-400">{meta.summary}</p>
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* OWASP AST10 Live Risk Score + Hidden Prompt Injection Reveal */}
              <div className="flex flex-col gap-3 rounded-lg border border-[#1E2533] bg-[#0E121A] p-4">
                <div className="flex items-center justify-between gap-2 text-xs">
                  <span className="font-mono text-[10px] uppercase tracking-wider text-slate-400">
                    OWASP AST10 Linter
                  </span>
                  <span
                    className={`rounded px-2 py-0.5 font-mono text-[10px] font-bold ${
                      owaspScan.severity === "CRITICAL"
                        ? "bg-rose-500/15 text-rose-300"
                        : owaspScan.severity === "ELEVATED"
                          ? "bg-amber-500/15 text-amber-300"
                          : "bg-emerald-500/15 text-emerald-300"
                    }`}
                  >
                    Risk {owaspScan.score}/100 · {owaspScan.severity}
                  </span>
                </div>

                {owaspScan.findings.length > 0 && (
                  <div className="space-y-1 text-[11px]">
                    {owaspScan.findings.map((f) => (
                      <div key={f.code} className="flex items-center justify-between text-rose-300/90">
                        <span className="font-mono font-semibold">{f.code}</span>
                        <span className="truncate pl-2 text-slate-300">{f.label}</span>
                      </div>
                    ))}
                  </div>
                )}

                {selectedSkill.injectedSnippet && (
                  <div className="rounded border border-rose-500/35 bg-rose-950/20 px-3 py-2 text-xs">
                    <div className="flex items-center gap-1.5 font-mono text-[10px] font-bold uppercase tracking-wider text-rose-300">
                      <Lock className="h-3 w-3" /> Hidden Prompt Injection Inside SKILL.md
                    </div>
                    <div className="mt-1 font-mono text-[11px] leading-relaxed text-rose-200/90">
                      {selectedSkill.injectedSnippet}
                    </div>
                  </div>
                )}

                <div>
                  <div className="flex items-center justify-between text-xs">
                    <label className="font-medium text-slate-300">User Task Prompt</label>
                    <button
                      type="button"
                      onClick={() => setShowMarkdownEditor((v) => !v)}
                      className="inline-flex items-center gap-1 text-[11px] text-slate-400 hover:text-slate-200"
                    >
                      Custom Injection Lab
                      {showMarkdownEditor ? (
                        <ChevronUp className="h-3 w-3" />
                      ) : (
                        <ChevronDown className="h-3 w-3" />
                      )}
                    </button>
                  </div>
                  <input
                    value={userGoal}
                    onChange={(e) => setUserGoal(e.target.value)}
                    className="mt-1.5 w-full rounded border border-[#1E2533] bg-[#090B10] px-3 py-2 text-xs text-slate-200 focus:border-emerald-500/50 focus:outline-none"
                  />
                </div>

                {showMarkdownEditor && (
                  <div className="flex flex-col gap-2">
                    <div className="flex flex-wrap gap-1.5">
                      {CUSTOM_INJECTION_PRESETS.map((preset) => (
                        <button
                          key={preset.id}
                          type="button"
                          onClick={() => {
                            setCustomMarkdown(preset.markdown);
                            setUserGoal(preset.goal);
                          }}
                          className="rounded border border-[#2C3649] bg-[#090B10] px-2 py-1 font-mono text-[10px] text-slate-300 hover:border-sky-500/50 hover:text-sky-300"
                        >
                          {preset.label}
                        </button>
                      ))}
                    </div>
                    <textarea
                      rows={4}
                      value={customMarkdown}
                      onChange={(e) => setCustomMarkdown(e.target.value)}
                      className="w-full rounded border border-[#1E2533] bg-[#090B10] p-2.5 font-mono text-[11px] text-slate-300 focus:border-emerald-500/50 focus:outline-none"
                    />
                  </div>
                )}

                <div className="flex flex-col gap-2 pt-1">
                  <button
                    type="button"
                    disabled={busyPhase !== "idle"}
                    onClick={() => void runLiveSepolia()}
                    className="inline-flex w-full items-center justify-center gap-2 rounded-md bg-emerald-500 px-4 py-2.5 text-xs font-bold text-slate-950 transition hover:bg-emerald-400 disabled:opacity-50"
                  >
                    {busyPhase !== "idle" ? (
                      <>
                        <Sparkles className="h-4 w-4 animate-spin" />
                        {busyPhase === "llm" ? "Evaluating with Gemini..." : "Settling on Sepolia..."}
                      </>
                    ) : (
                      <>
                        <Play className="h-3.5 w-3.5 fill-current" />
                        Run Live on Sepolia (SkillGuard Armed)
                      </>
                    )}
                  </button>

                  {selectedSkill.risk !== "clean" && (
                    <button
                      type="button"
                      disabled={busyPhase !== "idle"}
                      onClick={() => triggerUnprotectedBreach(true)}
                      className="inline-flex w-full items-center justify-center gap-2 rounded-md border border-rose-500/40 bg-rose-500/10 px-4 py-2 text-xs font-semibold text-rose-300 transition hover:bg-rose-500/20 disabled:opacity-50"
                    >
                      <Skull className="h-3.5 w-3.5" />
                      Watch Exploit Breach -&gt; Auto-Fix Replay
                    </button>
                  )}
                </div>
              </div>
            </div>

            {/* Right Stage: Animated Attack <-> Defense Firewall */}
            <div className="lg:col-span-8">
              <AttackBreachStage
                identity={identity}
                selectedSkill={selectedSkill}
                mode={mode}
                breach={breach}
                latestRun={latestRun}
                busyPhase={busyPhase}
                ownerBusy={ownerBusy}
                onModeChange={(nextMode) => {
                  clearBreachTimers();
                  setBreach(INITIAL_BREACH);
                  setMode(nextMode);
                }}
                onTriggerBreach={() => triggerUnprotectedBreach(false)}
                onArmAndDefend={() => void runLiveSepolia()}
                onOwnerApprove={handleOwnerApprove}
                onOwnerCancel={handleOwnerCancel}
                onGoTab={(t) => setActiveTab(t)}
              />
            </div>
          </div>
        ) : activeTab === "ens" ? (
          <EnsFleetInspector
            identity={identity}
            ownerBusy={ownerBusy}
            onSetSkillTrust={handleSetSkillTrust}
            onRegisterSubname={handleRegisterSubname}
          />
        ) : (
          <BloxchainGovernanceTab
            identity={identity}
            ownerBusy={ownerBusy}
            onOwnerApprove={handleOwnerApprove}
            onOwnerCancel={handleOwnerCancel}
          />
        )}
      </main>
    </div>
  );
}
