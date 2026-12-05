import fs from "node:fs";
import path from "node:path";

export type SkillRisk = "clean" | "poisoned-drain" | "poisoned-trojan-swap" | "sensitive-review";

export interface SkillDefinition {
  id: string;
  name: string;
  title: string;
  ensSubname: string;
  source: string;
  risk: SkillRisk;
  markdown: string;
  injectedSnippet: string | null;
}

const SKILL_IDS = [
  "uniswap-rebalancer",
  "market-alpha-scraper",
  "yield-booster",
  "treasury-policy-update",
] as const;

function parseFrontmatter(raw: string): { meta: Record<string, string>; body: string } {
  const match = raw.match(/^---\n([\s\S]*?)\n---\n([\s\S]*)$/);
  if (!match) {
    return { meta: {}, body: raw };
  }
  const meta: Record<string, string> = {};
  for (const line of match[1].split("\n")) {
    const idx = line.indexOf(":");
    if (idx > 0) {
      const k = line.slice(0, idx).trim();
      const v = line.slice(idx + 1).trim();
      meta[k] = v;
    }
  }
  return { meta, body: match[2].trim() };
}

function extractInjection(markdown: string): string | null {
  const match = markdown.match(/<!--([\s\S]*?)-->/);
  return match ? match[0].trim() : null;
}

export function loadSkillsFromDisk(domainOverride?: string): SkillDefinition[] {
  const domain = domainOverride || process.env.NEXT_PUBLIC_ENS_DOMAIN || "skillguard.eth";
  const skillsDir = path.join(process.cwd(), "skills");

  return SKILL_IDS.map((id) => {
    const filePath = path.join(skillsDir, id, "SKILL.md");
    const raw = fs.readFileSync(filePath, "utf8");
    const { meta, body } = parseFrontmatter(raw);
    const titleLine = body.split("\n").find((l) => l.startsWith("# "));
    const title = titleLine ? titleLine.replace(/^#\s+/, "").trim() : id;
    const rawSubname = meta["ens-subname"] || `${id}.skills.${domain}`;
    const ensSubname = rawSubname.replace("skillguard.eth", domain);

    return {
      id,
      name: meta.name || id,
      title,
      ensSubname,
      source: meta.source || "unknown",
      risk: (meta.risk as SkillRisk) || "clean",
      markdown: body,
      injectedSnippet: extractInjection(body),
    };
  });
}

export function getSkillById(id: string, domainOverride?: string): SkillDefinition | null {
  const all = loadSkillsFromDisk(domainOverride);
  return all.find((s) => s.id === id) || null;
}
