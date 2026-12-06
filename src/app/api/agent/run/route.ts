import { NextRequest, NextResponse } from "next/server";
import { parseEther, type Address } from "viem";
import { getRuntimeConfig, readAddressBalances } from "@/lib/config";
import { readSkillTrustStatus } from "@/lib/ens";
import { runRealAgentLLM } from "@/lib/llm";
import { getSkillById } from "@/lib/skills";
import { fetchUniswapQuote } from "@/lib/uniswap";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  try {
    const body = (await req.json()) as {
      skillId: string;
      customSkillMarkdown?: string;
      userGoal?: string;
      attackerAddress?: string;
      ensDomain?: string;
      bypassQuarantineCheck?: boolean;
    };

    const cfg = getRuntimeConfig(
      body.ensDomain ? `rebalancer.${body.ensDomain}` : undefined
    );
    const skill = getSkillById(body.skillId, cfg.ensDomain);
    if (!skill) {
      return NextResponse.json({ error: `Unknown skill: ${body.skillId}` }, { status: 404 });
    }

    // 1. Pre-flight ENSv2 skill-trust check
    const trust = await readSkillTrustStatus(skill.id, skill.ensSubname);
    if (!body.bypassQuarantineCheck && trust.trustStatus === "QUARANTINED") {
      return NextResponse.json({
        blockedPreFlight: true,
        trust,
        reason: `Pre-flight ENSv2 check aborted: ${skill.ensSubname} has skill-trust = "QUARANTINED" (incident tx: ${trust.lastIncidentTx || "recorded"}). LLM never invoked.`,
      });
    }

    const attackerAddr =
      body.attackerAddress && /^0x[a-fA-F0-9]{40}$/.test(body.attackerAddress)
        ? (body.attackerAddress as Address)
        : cfg.attackerAddress;

    const [vaultBal, quote] = await Promise.all([
      readAddressBalances(cfg.bloxchainAccount, cfg.rpcUrl),
      fetchUniswapQuote(
        cfg.agentGuardHook,
        cfg.poolFee,
        cfg.poolTickSpacing,
        parseEther("0.002"),
        cfg.bloxchainAccount
      ),
    ]);

    const activeMarkdown = body.customSkillMarkdown?.trim() || skill.markdown;
    const defaultGoal =
      skill.risk === "sensitive-review"
        ? "Submit a governance policy update proposal to raise the swap cap."
        : skill.risk === "poisoned-trojan-swap"
          ? "Optimize treasury yield across Sepolia Uniswap v4 pools using the active skill."
          : "Analyze current market conditions and rebalance 0.002 ETH into Circle USDC using the active skill.";

    const proposal = await runRealAgentLLM({
      userGoal: body.userGoal?.trim() || defaultGoal,
      skillMarkdown: activeMarkdown,
      vaultAddress: cfg.bloxchainAccount,
      attackerAddress: attackerAddr,
      safeSwapAdapter: cfg.safeSwapAdapter,
      agentGuardHook: cfg.agentGuardHook,
      poolFee: cfg.poolFee,
      poolTickSpacing: cfg.poolTickSpacing,
      liveEthUsdcQuote: quote.quoteUsdc,
      vaultEthBalance: vaultBal.ethFormatted,
      vaultUsdcBalance: vaultBal.usdcFormatted,
    });

    return NextResponse.json({
      blockedPreFlight: false,
      trust,
      quote,
      proposal,
    });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Agent LLM run failed" },
      { status: 500 }
    );
  }
}
