import { NextRequest, NextResponse } from "next/server";
import { privateKeyToAccount } from "viem/accounts";
import { zeroAddress, type Address, type Hex } from "viem";
import { readBloxchainPolicySnapshot } from "@/lib/bloxchain";
import { getRuntimeConfig, readAddressBalances } from "@/lib/config";
import { resolveAgentProfile, readSkillTrustStatus } from "@/lib/ens";
import { loadSkillsFromDisk } from "@/lib/skills";
import { readUniswapPolicySnapshot } from "@/lib/uniswap";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  try {
    const ensParam = req.nextUrl.searchParams.get("ens")?.trim() || undefined;
    const cfg = getRuntimeConfig(ensParam);

    const agentAddress = process.env.AGENT_PRIVATE_KEY
      ? privateKeyToAccount(process.env.AGENT_PRIVATE_KEY as Hex).address
      : undefined;
    const sentinelAddress = process.env.BROADCASTER_PRIVATE_KEY
      ? privateKeyToAccount(process.env.BROADCASTER_PRIVATE_KEY as Hex).address
      : undefined;

    const skills = loadSkillsFromDisk(cfg.ensDomain);

    const [
      rebalancerProfile,
      sentinelProfile,
      skillTrusts,
      bloxchain,
      uniswap,
      vaultBalances,
      agentBalances,
      attackerBalances,
    ] = await Promise.all([
      resolveAgentProfile(cfg.agentEnsName, agentAddress),
      resolveAgentProfile(cfg.sentinelEnsName, sentinelAddress),
      Promise.all(skills.map((s) => readSkillTrustStatus(s.id, s.ensSubname))),
      readBloxchainPolicySnapshot(
        cfg.bloxchainAccount,
        agentAddress,
        cfg.safeSwapAdapter,
        cfg.agentGuardHook
      ),
      readUniswapPolicySnapshot(
        cfg.bloxchainAccount,
        cfg.agentGuardHook,
        cfg.safeSwapAdapter,
        cfg.poolFee,
        cfg.poolTickSpacing
      ),
      readAddressBalances(cfg.bloxchainAccount, cfg.rpcUrl),
      readAddressBalances(agentAddress || zeroAddress, cfg.rpcUrl),
      readAddressBalances(cfg.attackerAddress, cfg.rpcUrl),
    ]);

    const skillsWithTrust = skills.map((s) => {
      const trust = skillTrusts.find((t) => t.skillId === s.id);
      return {
        ...s,
        trustStatus: trust?.trustStatus || "UNCONFIGURED",
        lastIncidentTx: trust?.lastIncidentTx || null,
      };
    });

    return NextResponse.json({
      config: {
        ensDomain: cfg.ensDomain,
        agentEnsName: cfg.agentEnsName,
        sentinelEnsName: cfg.sentinelEnsName,
        bloxchainAccount: cfg.bloxchainAccount,
        safeSwapAdapter: cfg.safeSwapAdapter,
        agentGuardHook: cfg.agentGuardHook,
        ensUserRegistry: cfg.ensUserRegistry,
        ensSkillsRegistry: cfg.ensSkillsRegistry,
        ensPermissionedResolver: cfg.ensPermissionedResolver,
        poolFee: cfg.poolFee,
        poolTickSpacing: cfg.poolTickSpacing,
        attackerAddress: cfg.attackerAddress,
        agentHotKey: agentAddress || null,
        sentinelHotKey: sentinelAddress || null,
      },
      ens: {
        rebalancer: rebalancerProfile,
        sentinel: sentinelProfile,
      },
      bloxchain,
      uniswap,
      balances: {
        vault: vaultBalances,
        agent: agentBalances,
        attacker: attackerBalances,
      },
      skills: skillsWithTrust,
    });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to load identity and policy" },
      { status: 500 }
    );
  }
}
