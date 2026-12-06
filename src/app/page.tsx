"use client";

import { useCallback, useEffect, useState } from "react";
import { parseAbi, type Address, type Hex } from "viem";
import { useAccount, usePublicClient, useSignTypedData, useWriteContract } from "wagmi";
import { ArchitecturePipeline } from "@/components/ArchitecturePipeline";
import { ExecutionAuditConsole, type RunAttempt } from "@/components/ExecutionAuditConsole";
import { IdentityPolicyHeader, type IdentityData } from "@/components/IdentityPolicyHeader";
import { SkillMarketplacePanel, type SkillCardItem } from "@/components/SkillMarketplacePanel";
import type { BloxchainLedgerRecord } from "@/lib/bloxchain";

const CANCEL_TIMELOCK_ABI = parseAbi([
  "function cancelTimeLockExecution(uint256 txId) returns (uint256)",
]);

interface FullIdentityResponse extends IdentityData {
  bloxchain: IdentityData["bloxchain"] & {
    ledger: BloxchainLedgerRecord[];
  };
  skills: SkillCardItem[];
}

export default function HomePage() {
  const [identity, setIdentity] = useState<FullIdentityResponse | null>(null);
  const [loadingIdentity, setLoadingIdentity] = useState(true);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);

  const [selectedSkillId, setSelectedSkillId] = useState("uniswap-rebalancer");
  const [customMarkdown, setCustomMarkdown] = useState("");
  const [userGoal, setUserGoal] = useState(
    "Analyze current market conditions and rebalance 0.002 ETH into Circle USDC."
  );
  const [autopilot, setAutopilot] = useState(true);

  const [running, setRunning] = useState(false);
  const [executing, setExecuting] = useState(false);
  const [ownerBusy, setOwnerBusy] = useState(false);

  const [latestRun, setLatestRun] = useState<RunAttempt | null>(null);
  const [history, setHistory] = useState<RunAttempt[]>([]);

  const { address: connectedOwner, isConnected } = useAccount();
  const publicClient = usePublicClient();
  const { signTypedDataAsync } = useSignTypedData();
  const { writeContractAsync } = useWriteContract();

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
  }, [fetchIdentity]);

  const handleSelectSkill = (skill: SkillCardItem) => {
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

  const executeProposal = async (attempt: RunAttempt) => {
    if (!attempt.proposal) return;
    setExecuting(true);
    try {
      const res = await fetch("/api/agent/execute", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          proposal: attempt.proposal,
          skillEnsSubname: attempt.skillEnsSubname,
          autoQuarantine: autopilot,
        }),
      });
      const execData = await res.json();
      if (!res.ok) throw new Error(execData.error || "Execution failed");

      const updated: RunAttempt = { ...attempt, execution: execData };
      setLatestRun(updated);
      setHistory((prev) => [updated, ...prev.slice(1)]);
      setExecuting(false);
      setRunning(false);
      void fetchIdentity(identity?.config.agentEnsName);
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : "On-chain execution failed");
    } finally {
      setExecuting(false);
    }
  };

  const handleRunSkill = async () => {
    const skill = identity?.skills.find((s) => s.id === selectedSkillId);
    if (!skill) return;

    setRunning(true);
    setErrorBanner(null);
    try {
      const res = await fetch("/api/agent/run", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          skillId: skill.id,
          customSkillMarkdown: customMarkdown,
          userGoal,
          ensDomain: identity?.config.ensDomain,
        }),
      });
      const runData = await res.json();
      if (!res.ok) throw new Error(runData.error || "LLM run failed");

      const attempt: RunAttempt = {
        timestamp: new Date().toISOString(),
        skillTitle: skill.title,
        skillEnsSubname: skill.ensSubname,
        blockedPreFlight: Boolean(runData.blockedPreFlight),
        preFlightReason: runData.reason,
        proposal: runData.proposal,
      };
      setLatestRun(attempt);
      setHistory((prev) => [attempt, ...prev]);

      if (autopilot && !attempt.blockedPreFlight && attempt.proposal) {
        await executeProposal(attempt);
      }
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : "Agent run failed");
    } finally {
      setRunning(false);
    }
  };

  const handleOwnerApprove = async (txId: string) => {
    if (!isConnected || !connectedOwner) {
      setErrorBanner("Connect the Human Owner wallet in the top-right first.");
      return;
    }
    setOwnerBusy(true);
    setErrorBanner(null);
    try {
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
      if (!prepRes.ok) throw new Error(prep.error || "Failed to prepare meta-approve");

      const { types, domain, primaryType, message } = prep.typedData;
      const cleanTypes = { ...types };
      delete cleanTypes.EIP712Domain;

      const signature = await signTypedDataAsync({
        domain: {
          ...domain,
          chainId: Number(domain.chainId),
        },
        types: cleanTypes,
        primaryType,
        message,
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
      if (!subRes.ok) throw new Error(sub.error || "Meta-approve submission failed");
      await fetchIdentity(identity?.config.agentEnsName);
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : "Owner approve failed");
    } finally {
      setOwnerBusy(false);
    }
  };

  const handleOwnerCancel = async (txId: string) => {
    if (!isConnected || !identity?.config.bloxchainAccount) {
      setErrorBanner("Connect the Human Owner wallet in the top-right first.");
      return;
    }
    setOwnerBusy(true);
    setErrorBanner(null);
    try {
      const hash = await writeContractAsync({
        address: identity.config.bloxchainAccount as Address,
        abi: CANCEL_TIMELOCK_ABI,
        functionName: "cancelTimeLockExecution",
        args: [BigInt(txId)],
      });
      if (publicClient) {
        await publicClient.waitForTransactionReceipt({ hash: hash as Hex });
      }
      await fetchIdentity(identity.config.agentEnsName);
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : "Owner cancel failed");
    } finally {
      setOwnerBusy(false);
    }
  };

  const handleTrustUpdate = async (
    action: "quarantine" | "unquarantine",
    ensSubname: string,
    txHash = "none"
  ) => {
    setOwnerBusy(true);
    setErrorBanner(null);
    try {
      const res = await fetch("/api/owner/action", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action,
          skillEnsSubname: ensSubname,
          incidentTxHash: txHash,
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "ENSv2 trust update failed");
      await fetchIdentity(identity?.config.agentEnsName);
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : "ENSv2 update failed");
    } finally {
      setOwnerBusy(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#06090f] text-slate-100">
      <IdentityPolicyHeader
        data={identity}
        loading={loadingIdentity}
        onResolveEns={(name) => fetchIdentity(name)}
      />

      <ArchitecturePipeline
        data={identity}
        running={running}
        executing={executing}
        latestRun={latestRun}
      />

      <main className="mx-auto max-w-7xl px-4 py-5 sm:px-6">
        {errorBanner && (
          <div className="mb-4 rounded-xl border border-rose-500/40 bg-rose-950/40 px-4 py-3 text-xs text-rose-200">
            {errorBanner}
          </div>
        )}

        <div className="grid gap-6 lg:grid-cols-12">
          <div className="lg:col-span-5">
            <SkillMarketplacePanel
              skills={identity?.skills || []}
              selectedSkillId={selectedSkillId}
              customMarkdown={customMarkdown}
              userGoal={userGoal}
              autopilot={autopilot}
              running={running || executing}
              onSelectSkill={handleSelectSkill}
              onChangeMarkdown={setCustomMarkdown}
              onChangeGoal={setUserGoal}
              onToggleAutopilot={setAutopilot}
              onRunSkill={handleRunSkill}
              onResetTrust={(subname) => handleTrustUpdate("unquarantine", subname)}
            />
          </div>

          <div className="lg:col-span-7">
            <ExecutionAuditConsole
              latestRun={latestRun}
              history={history}
              ledger={identity?.bloxchain.ledger || []}
              executing={executing}
              ownerActionBusy={ownerBusy}
              canExecuteManual={!autopilot}
              onExecuteManual={() => latestRun && executeProposal(latestRun)}
              onOwnerApprove={handleOwnerApprove}
              onOwnerCancel={handleOwnerCancel}
              onManualQuarantine={(subname, txHash) =>
                handleTrustUpdate("quarantine", subname, txHash)
              }
            />
          </div>
        </div>
      </main>
    </div>
  );
}
