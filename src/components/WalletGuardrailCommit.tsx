"use client";

import { useState } from "react";
import { Connection, PublicKey, Transaction, TransactionInstruction } from "@solana/web3.js";
import { CheckCircle2, ExternalLink, ShieldCheck, Wallet } from "lucide-react";

const MEMO_PROGRAM_ID = new PublicKey("MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr");

interface SolanaProvider {
  isPhantom?: boolean;
  isSolflare?: boolean;
  publicKey?: { toString(): string };
  connect(): Promise<{ publicKey: { toString(): string } }>;
  signAndSendTransaction(tx: Transaction): Promise<{ signature: string }>;
}

declare global {
  interface Window {
    solana?: SolanaProvider;
    solflare?: SolanaProvider;
  }
}

export function WalletGuardrailCommit({
  mintAddress,
  symbol,
  score,
  verdict,
  safeMaxClipUsd,
}: {
  mintAddress: string;
  symbol: string;
  score: number;
  verdict: "PASS" | "CAUTION" | "BLOCK";
  safeMaxClipUsd: number;
}) {
  const [walletAddr, setWalletAddr] = useState<string | null>(null);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [txSig, setTxSig] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const getProvider = (): SolanaProvider | null => {
    if (typeof window === "undefined") return null;
    return window.solana || window.solflare || null;
  };

  async function handleConnect() {
    const provider = getProvider();
    if (!provider) {
      setStatusMsg("No Phantom/Solflare extension detected — Paper Mode active.");
      return;
    }
    try {
      setBusy(true);
      const res = await provider.connect();
      setWalletAddr(res.publicKey.toString());
      setStatusMsg("Wallet connected. Switch wallet network to Devnet to sign a free on-chain guardrail receipt.");
    } catch (e) {
      setStatusMsg(e instanceof Error ? e.message : "Wallet connection cancelled.");
    } finally {
      setBusy(false);
    }
  }

  async function handleCommitDevnetMemo() {
    const provider = getProvider();
    if (!provider || !walletAddr) {
      await handleConnect();
      return;
    }
    try {
      setBusy(true);
      setStatusMsg("Building Solana Devnet Memo receipt transaction...");
      const rpc = process.env.NEXT_PUBLIC_SOLANA_DEVNET_RPC || "https://api.devnet.solana.com";
      const conn = new Connection(rpc, "confirmed");
      const payer = new PublicKey(walletAddr);
      const memoPayload = `TAILGUARD|${symbol}|${mintAddress.slice(0, 8)}|SCORE:${score}|${verdict}|SAFE_CLIP:$${safeMaxClipUsd}|${new Date().toISOString()}`;

      const ix = new TransactionInstruction({
        keys: [{ pubkey: payer, isSigner: true, isWritable: false }],
        programId: MEMO_PROGRAM_ID,
        data: Buffer.from(memoPayload, "utf-8"),
      });

      const { blockhash } = await conn.getLatestBlockhash("confirmed");
      const tx = new Transaction({ recentBlockhash: blockhash, feePayer: payer }).add(ix);
      const { signature } = await provider.signAndSendTransaction(tx);
      setTxSig(signature);
      setStatusMsg("On-chain Solana Devnet Guardrail Receipt confirmed!");
    } catch (e) {
      setStatusMsg(
        `Devnet commit note: ${e instanceof Error ? e.message : "Ensure wallet is on Solana Devnet with devnet SOL."}`
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="rounded-2xl border border-[#1B2842] bg-[#0C1220] p-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2 text-xs font-mono-num uppercase tracking-wider text-[#14F195]">
            <ShieldCheck className="h-4 w-4" />
            On-Chain Solana Devnet Guardrail Receipt (Paper Execution)
          </div>
          <p className="mt-1 text-xs text-slate-400">
            Sign a zero-risk Solana Devnet Memo recording this pre-trade risk audit ({symbol} · Score {score}/100 · {verdict}).
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {!walletAddr ? (
            <button
              type="button"
              onClick={handleConnect}
              disabled={busy}
              className="inline-flex items-center gap-2 rounded-xl border border-[#22D3EE]/50 bg-[#0F2235] px-4 py-2 text-xs font-semibold text-[#7DD3FC] transition hover:bg-[#14304A] disabled:opacity-50"
            >
              <Wallet className="h-3.5 w-3.5" />
              Connect Phantom / Solflare
            </button>
          ) : (
            <span className="rounded-xl border border-[#14F195]/40 bg-[#0B261E] px-3 py-1.5 font-mono-num text-xs text-[#14F195]">
              {walletAddr.slice(0, 4)}...{walletAddr.slice(-4)}
            </span>
          )}

          <button
            type="button"
            onClick={handleCommitDevnetMemo}
            disabled={busy}
            className="inline-flex items-center gap-2 rounded-xl bg-[#14F195] px-4 py-2 text-xs font-bold text-[#052E16] transition hover:bg-[#3BF5A9] disabled:opacity-50"
          >
            <CheckCircle2 className="h-3.5 w-3.5" />
            {busy ? "Working..." : "Commit Devnet Receipt"}
          </button>
        </div>
      </div>

      {statusMsg && (
        <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#1E2E4A] bg-[#080D18] px-3 py-2 text-xs text-slate-300">
          <span>{statusMsg}</span>
          {txSig && (
            <a
              href={`https://solscan.io/tx/${txSig}?cluster=devnet`}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1 font-mono-num font-semibold text-[#14F195] underline"
            >
              View on Solscan Devnet <ExternalLink className="h-3 w-3" />
            </a>
          )}
        </div>
      )}
    </div>
  );
}
