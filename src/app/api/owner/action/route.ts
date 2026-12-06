import { NextRequest, NextResponse } from "next/server";
import {
  GuardController,
  MetaTransactionSigner,
  type MetaTransaction,
  type TxAction,
  type TxStatus,
} from "@bloxchain/sdk";
import { createWalletClient, http, parseAbi, type Address, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { sepolia } from "viem/chains";
import { buildOwnerMetaApprovePayload } from "@/lib/bloxchain";
import { getRuntimeConfig, getSepoliaPublicClient } from "@/lib/config";
import { registerSkillSubnameOnEns, sentinelWriteSkillTrust } from "@/lib/ens";

const OWNER_CANCEL_ABI = parseAbi([
  "function cancelTimeLockExecution(uint256 txId) returns (uint256)",
]);

async function broadcastSignedMetaApprove(
  unsignedMetaTx: MetaTransaction,
  signature: Hex
): Promise<Hex> {
  const broadcasterPk = process.env.BROADCASTER_PRIVATE_KEY as Hex | undefined;
  if (!broadcasterPk) throw new Error("BROADCASTER_PRIVATE_KEY missing");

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
  const signed = await signerHelper.createSignedMetaTransactionWithSignature(
    unsignedMetaTx,
    signature
  );
  const guard = new GuardController(
    publicClient,
    broadcasterWallet,
    cfg.bloxchainAccount,
    sepolia
  );
  const res = await guard.approveTimeLockExecutionWithMetaTx(signed, {
    from: broadcaster.address,
    gas: 3_000_000n,
  });
  await guard.waitForTransactionAndAssertInner(res);
  return res.hash;
}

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
      action:
        | "prepare_meta_approve"
        | "submit_meta_approve"
        | "demo_owner_approve"
        | "demo_owner_cancel"
        | "quarantine"
        | "unquarantine"
        | "register_skill_subname";
      txId?: string;
      ownerAddress?: Address;
      unsignedMetaTx?: Record<string, unknown>;
      signature?: Hex;
      skillEnsSubname?: string;
      incidentTxHash?: string;
      label?: string;
      description?: string;
      skillHashHex?: string;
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
      const revived = reviveMetaTxBigInts(body.unsignedMetaTx);
      const txHash = await broadcastSignedMetaApprove(revived, body.signature);
      return NextResponse.json({ txHash });
    }

    if (body.action === "demo_owner_approve") {
      if (!body.txId) {
        return NextResponse.json({ error: "txId is required" }, { status: 400 });
      }
      const ownerPk = process.env.OWNER_PRIVATE_KEY as Hex | undefined;
      if (!ownerPk) {
        return NextResponse.json({ error: "OWNER_PRIVATE_KEY not configured" }, { status: 400 });
      }
      const cfg = getRuntimeConfig();
      const ownerAccount = privateKeyToAccount(ownerPk);
      const ownerWallet = createWalletClient({
        account: ownerAccount,
        chain: sepolia,
        transport: http(cfg.rpcUrl),
      });
      const prep = await buildOwnerMetaApprovePayload(BigInt(body.txId), ownerAccount.address);
      const td = prep.typedData as unknown as {
        domain: Record<string, unknown>;
        types: Record<string, { name: string; type: string }[]>;
        primaryType: string;
        message: Record<string, unknown>;
      };
      const cleanTypes = { ...td.types };
      delete cleanTypes.EIP712Domain;

      const signature = await ownerWallet.signTypedData({
        domain: {
          ...td.domain,
          chainId: Number(td.domain.chainId),
        } as Record<string, unknown>,
        types: cleanTypes,
        primaryType: td.primaryType,
        message: td.message,
      });
      const txHash = await broadcastSignedMetaApprove(prep.unsigned, signature);
      return NextResponse.json({ txHash, mode: "sandbox_owner_eip712" });
    }

    if (body.action === "demo_owner_cancel") {
      if (!body.txId) {
        return NextResponse.json({ error: "txId is required" }, { status: 400 });
      }
      const ownerPk = process.env.OWNER_PRIVATE_KEY as Hex | undefined;
      if (!ownerPk) {
        return NextResponse.json({ error: "OWNER_PRIVATE_KEY not configured" }, { status: 400 });
      }
      const cfg = getRuntimeConfig();
      const publicClient = getSepoliaPublicClient(cfg.rpcUrl);
      const ownerAccount = privateKeyToAccount(ownerPk);
      const ownerWallet = createWalletClient({
        account: ownerAccount,
        chain: sepolia,
        transport: http(cfg.rpcUrl),
      });
      const txHash = await ownerWallet.writeContract({
        address: cfg.bloxchainAccount,
        abi: OWNER_CANCEL_ABI,
        functionName: "cancelTimeLockExecution",
        args: [BigInt(body.txId)],
      });
      await publicClient.waitForTransactionReceipt({ hash: txHash });
      return NextResponse.json({ txHash, mode: "sandbox_owner_cancel" });
    }

    if (body.action === "register_skill_subname") {
      if (!body.label) {
        return NextResponse.json({ error: "label is required" }, { status: 400 });
      }
      const res = await registerSkillSubnameOnEns(
        body.label,
        body.description || "Verified autonomous DeFi skill",
        body.skillHashHex || "0x0"
      );
      if (res.error) {
        return NextResponse.json({ error: res.error }, { status: 500 });
      }
      return NextResponse.json(res);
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
