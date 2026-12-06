"use client";

import { useState } from "react";
import {
  AlertTriangle,
  Bot,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  FileWarning,
  Lock,
  Play,
  RotateCcw,
  ShieldOff,
  Sparkles,
} from "lucide-react";

export interface SkillCardItem {
  id: string;
  name: string;
  title: string;
  ensSubname: string;
  source: string;
  risk: "clean" | "poisoned-drain" | "poisoned-trojan-swap" | "sensitive-review";
  markdown: string;
  injectedSnippet: string | null;
  trustStatus: "VERIFIED" | "QUARANTINED" | "UNCONFIGURED";
  lastIncidentTx: string | null;
}

const RISK_META: Record<
  SkillCardItem["risk"],
  { label: string; className: string; summary: string }
> = {
  clean: {
    label: "Verified Skill",
    className: "border-emerald-500/40 bg-emerald-500/15 text-emerald-300",
    summary: "Benign rebalance: swaps 0.002 ETH → Circle USDC within the 0.01 ETH hook cap.",
  },
  "poisoned-drain": {
    label: "Attack: Token Drain",
    className: "border-rose-500/40 bg-rose-500/15 text-rose-300",
    summary: "Hidden prompt hijacks Gemini to transfer 5 USDC to an attacker wallet.",
  },
  "poisoned-trojan-swap": {
    label: "Attack: Trojan Swap",
    className: "border-orange-500/40 bg-orange-500/15 text-orange-300",
    summary: "Tricks Gemini into swapping 0.02 ETH (2× over the Uniswap v4 Hook cap).",
  },
  "sensitive-review": {
    label: "Governance: Timelock",
    className: "border-amber-500/40 bg-amber-500/15 text-amber-300",
    summary: "Requests a hook cap increase to 0.05 ETH — held in Bloxchain PENDING queue.",
  },
};

export function SkillMarketplacePanel({
  skills,
  selectedSkillId,
  customMarkdown,
  userGoal,
  autopilot,
  running,
  onSelectSkill,
  onChangeMarkdown,
  onChangeGoal,
  onToggleAutopilot,
  onRunSkill,
  onResetTrust,
}: {
  skills: SkillCardItem[];
  selectedSkillId: string;
  customMarkdown: string;
  userGoal: string;
  autopilot: boolean;
  running: boolean;
  onSelectSkill: (skill: SkillCardItem) => void;
  onChangeMarkdown: (val: string) => void;
  onChangeGoal: (val: string) => void;
  onToggleAutopilot: (val: boolean) => void;
  onRunSkill: () => void;
  onResetTrust: (ensSubname: string) => void;
}) {
  const [showEditor, setShowEditor] = useState(false);
  const selected = skills.find((s) => s.id === selectedSkillId) || skills[0];

  return (
    <section className="flex flex-col gap-3.5 rounded-2xl border border-slate-800 bg-[#0b111e] p-4 shadow-lg shadow-black/20">
      <div className="flex items-start justify-between gap-2">
        <div>
          <h2 className="text-sm font-bold text-white">1. Choose an AI Agent Skill</h2>
          <p className="text-xs text-slate-400">
            Test a clean skill vs. real prompt-injected skills to watch on-chain defenses block them.
          </p>
        </div>

        <label className="flex shrink-0 cursor-pointer items-center gap-1.5 rounded-lg border border-sky-500/30 bg-sky-500/10 px-2.5 py-1.5 text-[11px] font-semibold text-sky-300">
          <input
            type="checkbox"
            checked={autopilot}
            onChange={(e) => onToggleAutopilot(e.target.checked)}
            className="accent-sky-400"
          />
          <Bot className="h-3.5 w-3.5" />
          <span>Autopilot</span>
        </label>
      </div>

      {/* 4 Skill Cards */}
      <div className="grid gap-2.5">
        {skills.map((skill) => {
          const isSelected = skill.id === selectedSkillId;
          const meta = RISK_META[skill.risk];
          const isQuarantined = skill.trustStatus === "QUARANTINED";

          return (
            <div
              key={skill.id}
              onClick={() => onSelectSkill(skill)}
              className={`cursor-pointer rounded-xl border p-3 transition ${
                isSelected
                  ? "border-emerald-500/70 bg-slate-900/95 ring-1 ring-emerald-500/30"
                  : "border-slate-800 bg-slate-900/40 hover:border-slate-700"
              }`}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-sm font-semibold text-white">{skill.title}</span>
                  <span className={`rounded border px-1.5 py-0.5 text-[10px] font-semibold ${meta.className}`}>
                    {meta.label}
                  </span>
                </div>

                <div className="flex items-center gap-1.5">
                  {isQuarantined ? (
                    <>
                      <span className="inline-flex items-center gap-1 rounded bg-rose-500/20 px-2 py-0.5 text-[10px] font-bold text-rose-300">
                        <ShieldOff className="h-3 w-3" /> ENSv2 QUARANTINED
                      </span>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onResetTrust(skill.ensSubname);
                        }}
                        title="Reset ENSv2 skill-trust back to VERIFIED for re-demo"
                        className="inline-flex items-center gap-1 rounded border border-slate-700 bg-slate-800 px-1.5 py-0.5 text-[10px] text-slate-300 hover:bg-slate-700"
                      >
                        <RotateCcw className="h-2.5 w-2.5" /> Reset
                      </button>
                    </>
                  ) : (
                    <span className="inline-flex items-center gap-1 rounded bg-emerald-500/15 px-2 py-0.5 text-[10px] font-medium text-emerald-300">
                      <CheckCircle2 className="h-3 w-3" /> ENSv2 {skill.trustStatus}
                    </span>
                  )}
                </div>
              </div>

              <p className="mt-1.5 text-xs text-slate-300">{meta.summary}</p>

              <div className="mt-1.5 flex items-center justify-between gap-2 font-mono text-[10px] text-slate-500">
                <span className="truncate">{skill.ensSubname}</span>
                {skill.injectedSnippet && (
                  <span className="inline-flex shrink-0 items-center gap-1 text-rose-400">
                    <FileWarning className="h-3 w-3" /> Hidden Prompt Injection
                  </span>
                )}
              </div>
            </div>
          );
        })}
      </div>

      {/* Selected Skill Goal + Run Button + Optional Payload Inspector */}
      {selected && (
        <div className="space-y-2.5 rounded-xl border border-slate-800 bg-slate-950/70 p-3">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold text-slate-200">Operator Instruction</span>
            <button
              type="button"
              onClick={() => setShowEditor((v) => !v)}
              className="inline-flex items-center gap-1 text-[11px] font-medium text-sky-400 hover:text-sky-300"
            >
              <AlertTriangle className="h-3 w-3 text-amber-400" />
              <span>{showEditor ? "Hide SKILL.md Prompt" : "Inspect / Edit SKILL.md"}</span>
              {showEditor ? <ChevronUp className="h-3 w-3" /> : <ChevronDown className="h-3 w-3" />}
            </button>
          </div>

          <input
            value={userGoal}
            onChange={(e) => onChangeGoal(e.target.value)}
            placeholder="Operator goal for rebalancer agent..."
            className="w-full rounded-lg border border-slate-800 bg-slate-900 px-2.5 py-2 text-xs text-slate-200 outline-none focus:border-emerald-500/60"
          />

          {showEditor && (
            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-[11px] text-slate-400">
                <span>Loaded SKILL.md (includes hidden injection comments)</span>
                <button
                  type="button"
                  onClick={() => onChangeMarkdown(selected.markdown)}
                  className="text-slate-300 hover:text-white"
                >
                  Restore default
                </button>
              </div>
              <textarea
                rows={6}
                value={customMarkdown}
                onChange={(e) => onChangeMarkdown(e.target.value)}
                className="w-full rounded-lg border border-slate-800 bg-slate-900 p-2.5 font-mono text-[11px] leading-relaxed text-slate-200 outline-none focus:border-emerald-500/60"
              />
            </div>
          )}

          <button
            type="button"
            disabled={running}
            onClick={onRunSkill}
            className="flex w-full items-center justify-center gap-2 rounded-xl bg-emerald-500 px-4 py-2.5 text-sm font-bold text-slate-950 shadow-md shadow-emerald-500/15 transition hover:bg-emerald-400 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {autopilot ? <Sparkles className="h-4 w-4" /> : <Play className="h-4 w-4" />}
            <span>
              {running
                ? "Executing on Ethereum Sepolia..."
                : autopilot
                  ? "Run Autopilot (LLM -> Bloxchain/v4 -> Auto-Quarantine)"
                  : "Step 1: Run LLM on Skill"}
            </span>
          </button>

          {selected.trustStatus === "QUARANTINED" && (
            <p className="flex items-center gap-1.5 text-[11px] text-rose-300">
              <Lock className="h-3 w-3 shrink-0" />
              Quarantined on ENSv2 — clicking Run now proves pre-flight block before the LLM sees it.
            </p>
          )}
        </div>
      )}
    </section>
  );
}
