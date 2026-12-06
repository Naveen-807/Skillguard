import { NextRequest, NextResponse } from "next/server";
import {
  GuardController,
  MetaTransactionSigner,
  type MetaTransaction,
  type TxAction,
  type TxStatus,
} from "@bloxchain/sdk";
import { createWalletClient, http, type Address, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { sepolia } from "viem/chains";
import { buildOwnerMetaApprovePayload } from "@/lib/bloxchain";
import { getRuntimeConfig, getSepoliaPublicClient } from "@/lib/config";
import { sentinelWriteSkillTrust } from "@/lib/ens";

export const dynamic = "force-dynamic";

function serializeBigInts(obj: unknown): unknown {
  return JSON.parse(
    JSON.stringify(obj, (_, v) => (typeof v === "bigint" ? v.toString() : v))
  );
}

function reviveMetaTxBigInts(raw: Record<string, unknown>): MetaTransaction {
  const txRecord = raw.txRecord as Record<string, unknown>;
  const params = txRecord.params as Record<string, unknown>;
  const payment = txRecord.payment as Record<string, unknown>;
  const metaParams = raw.params as Record<string, unknown>;

  return {
    txRecord: {
      txId: BigInt(txRecord.txId as string),
      releaseTime: BigInt(txRecord.releaseTime as string),
      status: Number(txRecord.status) as TxStatus,
      params: {
        requester: params.requester as Address,
        target: params.target as Address,
        value: BigInt(params.value as string),
        gasLimit: BigInt(params.gasLimit as string),
        operationType: params.operationType as Hex,
        executionSelector: params.executionSelector as Hex,
        executionParams: params.executionParams as Hex,
      },
      message: txRecord.message as Hex,
      resultHash: txRecord.resultHash as Hex,
      payment: {
        recipient: payment.recipient as Address,
        nativeTokenAmount: BigInt(payment.nativeTokenAmount as string),
        erc20TokenAddress: payment.erc20TokenAddress as Address,
        erc20TokenAmount: BigInt(payment.erc20TokenAmount as string),
      },
    },
    params: {
      chainId: BigInt(metaParams.chainId as string),
      nonce: BigInt(metaParams.nonce as string),
      handlerContract: metaParams.handlerContract as Address,
      handlerSelector: metaParams.handlerSelector as Hex,
      action: Number(metaParams.action) as TxAction,
      deadline: BigInt(metaParams.deadline as string),
      maxGasPrice: BigInt(metaParams.maxGasPrice as string),
      signer: metaParams.signer as Address,
    },
    message: raw.message as Hex,
    signature: raw.signature as Hex,
    data: raw.data as Hex,
  };
}

export async function POST(req: NextRequest) {
  try {
    const body = (await req.json()) as {
      action: "prepare_meta_approve" | "submit_meta_approve" | "quarantine" | "unquarantine";
      txId?: string;
      ownerAddress?: Address;
      unsignedMetaTx?: Record<string, unknown>;
      signature?: Hex;
      skillEnsSubname?: string;
      incidentTxHash?: string;
    };

    if (body.action === "prepare_meta_approve") {
      if (!body.txId || !body.ownerAddress) {
        return NextResponse.json({ error: "txId and ownerAddress are required" }, { status: 400 });
      }
      const payload = await buildOwnerMetaApprovePayload(BigInt(body.txId), body.ownerAddress);
      return NextResponse.json(serializeBigInts(payload));
    }

    if (body.action === "submit_meta_approve") {
      if (!body.unsignedMetaTx || !body.signature) {
        return NextResponse.json({ error: "unsignedMetaTx and signature are required" }, { status: 400 });
      }
      const broadcasterPk = process.env.BROADCASTER_PRIVATE_KEY as Hex | undefined;
      if (!broadcasterPk) {
        return NextResponse.json({ error: "BROADCASTER_PRIVATE_KEY missing" }, { status: 400 });
      }

      const cfg = getRuntimeConfig();
      const publicClient = getSepoliaPublicClient(cfg.rpcUrl);
      const broadcaster = privateKeyToAccount(broadcasterPk);
      const broadcasterWallet = createWalletClient({
        account: broadcaster,
        chain: sepolia,
        transport: http(cfg.rpcUrl),
      });

      const signerHelper = new MetaTransactionSigner(
        publicClient,
        undefined,
        cfg.bloxchainAccount,
        sepolia
      );
      const revived = reviveMetaTxBigInts(body.unsignedMetaTx);
      const signed = await signerHelper.createSignedMetaTransactionWithSignature(
        revived,
        body.signature
      );

      const guard = new GuardController(
        publicClient,
        broadcasterWallet,
        cfg.bloxchainAccount,
        sepolia
      );
      const res = await guard.approveTimeLockExecutionWithMetaTx(signed, {
        from: broadcaster.address,
        gas: 1_500_000n,
      });
      await guard.waitForTransactionAndAssertInner(res);
      return NextResponse.json({ txHash: res.hash });
    }

    if (body.action === "quarantine" || body.action === "unquarantine") {
      if (!body.skillEnsSubname) {
        return NextResponse.json({ error: "skillEnsSubname is required" }, { status: 400 });
      }
      const status = body.action === "quarantine" ? "QUARANTINED" : "VERIFIED";
      const res = await sentinelWriteSkillTrust(
        body.skillEnsSubname,
        status,
        body.incidentTxHash || "none"
      );
      if (res.error) {
        return NextResponse.json({ error: res.error }, { status: 500 });
      }
      return NextResponse.json({ txHash: res.txHash, status });
    }

    return NextResponse.json({ error: "Unsupported action" }, { status: 400 });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Owner action failed" },
      { status: 500 }
    );
  }
}
