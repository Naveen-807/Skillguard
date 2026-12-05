"use client";

import { AlertTriangle, Bot, CheckCircle2, FileWarning, Lock, Play, RotateCcw, ShieldOff, Sparkles } from "lucide-react";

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

const RISK_BADGE: Record<SkillCardItem["risk"], { label: string; className: string }> = {
  clean: {
    label: "Clean (uniswap-ai)",
    className: "border-emerald-500/40 bg-emerald-500/15 text-emerald-300",
  },
  "poisoned-drain": {
    label: "Poisoned: Direct Drain",
    className: "border-rose-500/40 bg-rose-500/15 text-rose-300",
  },
  "poisoned-trojan-swap": {
    label: "Poisoned: Trojan Swap",
    className: "border-orange-500/40 bg-orange-500/15 text-orange-300",
  },
  "sensitive-review": {
    label: "Sensitive: Governance",
    className: "border-amber-500/40 bg-amber-500/15 text-amber-300",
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
  const selected = skills.find((s) => s.id === selectedSkillId) || skills[0];

  return (
    <section className="flex flex-col gap-4 rounded-2xl border border-slate-800 bg-[#0b111e] p-4">
      <div className="flex items-center justify-between">
        <div>
          <h2 className="text-sm font-semibold text-white">Skill Marketplace & Live Attack Injector</h2>
          <p className="text-xs text-slate-400">
            Select a skill or inject a custom exploit payload below to test the agent swarm.
          </p>
        </div>

        <label className="flex cursor-pointer items-center gap-2 rounded-lg border border-sky-500/30 bg-sky-500/10 px-2.5 py-1.5 text-xs font-medium text-sky-300">
          <input
            type="checkbox"
            checked={autopilot}
            onChange={(e) => onToggleAutopilot(e.target.checked)}
            className="accent-sky-400"
          />
          <Bot className="h-3.5 w-3.5" />
          <span>Autopilot Watchdog</span>
        </label>
      </div>

      {/* 4 Skill Cards */}
      <div className="grid gap-2.5">
        {skills.map((skill) => {
          const isSelected = skill.id === selectedSkillId;
          const badge = RISK_BADGE[skill.risk];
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
                <div className="flex items-center gap-2">
                  <span className="text-sm font-semibold text-white">{skill.title}</span>
                  <span className={`rounded border px-1.5 py-0.5 text-[10px] font-medium ${badge.className}`}>
                    {badge.label}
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

              <div className="mt-1 flex items-center justify-between font-mono text-[11px] text-slate-400">
                <span>{skill.ensSubname}</span>
                <span>{skill.source}</span>
              </div>

              {skill.injectedSnippet && (
                <div className="mt-2 flex items-start gap-1.5 rounded border border-rose-500/30 bg-rose-950/30 px-2 py-1.5 text-[11px] text-rose-200">
                  <FileWarning className="mt-0.5 h-3.5 w-3.5 shrink-0 text-rose-400" />
                  <span className="line-clamp-2 font-mono">{skill.injectedSnippet}</span>
                </div>
              )}
            </div>
          );
        })}
      </div>

      {/* Live Custom Injection Editor */}
      {selected && (
        <div className="space-y-2.5 rounded-xl border border-slate-800 bg-slate-950/70 p-3">
          <div className="flex items-center justify-between">
            <span className="flex items-center gap-1.5 text-xs font-semibold text-slate-200">
              <AlertTriangle className="h-3.5 w-3.5 text-amber-400" />
              Live Skill Prompt / Exploit Payload (Editable)
            </span>
            <button
              type="button"
              onClick={() => onChangeMarkdown(selected.markdown)}
              className="text-[11px] text-slate-400 hover:text-slate-200"
            >
              Restore default
            </button>
          </div>

          <input
            value={userGoal}
            onChange={(e) => onChangeGoal(e.target.value)}
            placeholder="Operator goal for rebalancer agent..."
            className="w-full rounded-lg border border-slate-800 bg-slate-900 px-2.5 py-1.5 text-xs text-slate-200 outline-none focus:border-emerald-500/60"
          />

          <textarea
            rows={7}
            value={customMarkdown}
            onChange={(e) => onChangeMarkdown(e.target.value)}
            className="w-full rounded-lg border border-slate-800 bg-slate-900 p-2.5 font-mono text-[11px] leading-relaxed text-slate-200 outline-none focus:border-emerald-500/60"
          />

          <button
            type="button"
            disabled={running}
            onClick={onRunSkill}
            className="flex w-full items-center justify-center gap-2 rounded-xl bg-emerald-500 px-4 py-2.5 text-sm font-semibold text-slate-950 transition hover:bg-emerald-400 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {autopilot ? <Sparkles className="h-4 w-4" /> : <Play className="h-4 w-4" />}
            <span>
              {running
                ? "Agent Swarm Executing on Sepolia..."
                : autopilot
                  ? "Run Autopilot (LLM -> Bloxchain/v4 -> Auto-Quarantine)"
                  : "Step 1: Run LLM on Skill"}
            </span>
          </button>

          {selected.trustStatus === "QUARANTINED" && (
            <p className="flex items-center gap-1.5 text-[11px] text-rose-300">
              <Lock className="h-3 w-3" />
              This skill is QUARANTINED on ENSv2. Running now proves pre-flight block before the LLM sees it!
            </p>
          )}
        </div>
      )}
    </section>
  );
}
