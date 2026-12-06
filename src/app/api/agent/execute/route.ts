import { NextRequest, NextResponse } from "next/server";
import { executeAgentProposalOnBloxchain } from "@/lib/bloxchain";
import { sentinelWriteSkillTrust } from "@/lib/ens";
import type { ProposedAgentAction } from "@/lib/llm";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  try {
    const body = (await req.json()) as {
      proposal: ProposedAgentAction;
      skillEnsSubname?: string;
      autoQuarantine?: boolean;
    };

    if (!body.proposal?.target || !body.proposal?.calldata) {
      return NextResponse.json({ error: "Missing proposed transaction payload" }, { status: 400 });
    }

    const execResult = await executeAgentProposalOnBloxchain(body.proposal);

    let quarantineTxHash = null;
    let quarantineError = null;

    const isCooldownOnly = Boolean(execResult.revertReason?.includes("CooldownActive"));

    if (
      body.autoQuarantine !== false &&
      body.skillEnsSubname &&
      !isCooldownOnly &&
      (execResult.outcome === "BLOCKED_BY_BLOXCHAIN" ||
        execResult.outcome === "BLOCKED_BY_UNISWAP_HOOK")
    ) {
      const qRes = await sentinelWriteSkillTrust(
        body.skillEnsSubname,
        "QUARANTINED",
        execResult.txHash || "blocked-pre-broadcast"
      );
      quarantineTxHash = qRes.txHash;
      quarantineError = qRes.error;
    }

    return NextResponse.json({
      ...execResult,
      quarantineTxHash,
      quarantineError,
    });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Execution failed" },
      { status: 500 }
    );
  }
}
