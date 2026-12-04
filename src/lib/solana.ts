import type { SlippagePoint, SolanaMintAudit } from "./types";

const DEFAULT_SOLANA_RPC = "https://api.mainnet-beta.solana.com";
const USDC_MINT = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
const SPL_TOKEN_PROGRAM = "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA";
const TOKEN_2022_PROGRAM = "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb";

async function rpcCall<T>(method: string, params: unknown[]): Promise<T> {
  const rpcUrl = (process.env.SOLANA_RPC_URL || DEFAULT_SOLANA_RPC).trim();
  const res = await fetch(rpcUrl, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
  });
  if (!res.ok) {
    throw new Error(`Solana RPC HTTP ${res.status}`);
  }
  const json = (await res.json()) as { result?: T; error?: { message: string } };
  if (json.error) {
    throw new Error(`Solana RPC error: ${json.error.message}`);
  }
  return json.result as T;
}

/**
 * Live Solana Mainnet RPC Mint & Whale Concentration Audit:
 * - Checks SPL Token vs Token-2022 program ownership
 * - Reads Mint Authority, Freeze Authority, decimals, supply
 * - Flags dangerous Token-2022 extensions (permanentDelegate, transferFeeConfig, transferHook, nonTransferable)
 * - Computes Top-10 Holder Concentration via getTokenLargestAccounts
 */
export async function auditSolanaMint(mintAddress: string): Promise<SolanaMintAudit> {
  const start = Date.now();
  const warnings: string[] = [];
  const dangerousExtensions: string[] = [];

  try {
    const [acctRes, largestRes] = await Promise.all([
      rpcCall<{
        value: {
          owner: string;
          data: {
            parsed?: {
              info?: {
                decimals?: number;
                supply?: string;
                mintAuthority?: string | null;
                freezeAuthority?: string | null;
                extensions?: Array<{ extension?: string }>;
              };
            };
          };
        } | null;
      }>("getAccountInfo", [mintAddress, { encoding: "jsonParsed" }]),
      rpcCall<{
        value?: Array<{ address: string; amount: string; uiAmount: number | null }>;
      }>("getTokenLargestAccounts", [mintAddress]).catch(() => ({ value: undefined })),
    ]);

    const val = acctRes?.value;
    const owner = val?.owner || "";
    const tokenProgram: SolanaMintAudit["tokenProgram"] =
      owner === TOKEN_2022_PROGRAM
        ? "Token-2022"
        : owner === SPL_TOKEN_PROGRAM
          ? "SPL Token"
          : "Unknown";

    const info = val?.data?.parsed?.info;
    const decimals = info?.decimals ?? 6;
    const rawSupply = info?.supply ? Number(info.supply) : 0;
    const supplyUi = decimals > 0 ? rawSupply / Math.pow(10, decimals) : rawSupply;
    const mintAuthority = info?.mintAuthority ?? null;
    const freezeAuthority = info?.freezeAuthority ?? null;

    if (mintAuthority) {
      warnings.push("Active Mint Authority — issuer can mint additional supply.");
    }
    if (freezeAuthority) {
      warnings.push("Active Freeze Authority — issuer can freeze trader token accounts.");
    }

    const exts = info?.extensions || [];
    const riskySet = new Set([
      "permanentDelegate",
      "transferFeeConfig",
      "transferHook",
      "nonTransferable",
      "defaultAccountState",
    ]);
    for (const ext of exts) {
      if (ext.extension && riskySet.has(ext.extension)) {
        dangerousExtensions.push(ext.extension);
        warnings.push(`Token-2022 extension detected: ${ext.extension}`);
      }
    }

    const accounts = largestRes?.value || [];
    let top10HolderPct: number | null = null;
    if (accounts.length > 0 && rawSupply > 0) {
      const top10Sum = accounts.slice(0, 10).reduce((acc, a) => acc + Number(a.amount || 0), 0);
      top10HolderPct = Math.min(100, Math.round((top10Sum / rawSupply) * 10_000) / 100);
      if (top10HolderPct >= 50) {
        warnings.push(`Top-10 token accounts hold ${top10HolderPct.toFixed(1)}% of total supply.`);
      }
    }

    return {
      mintAddress,
      tokenProgram,
      decimals,
      supplyUi,
      mintAuthority,
      freezeAuthority,
      dangerousExtensions,
      top10HolderPct,
      largestAccountsCount: accounts.length,
      rpcLatencyMs: Date.now() - start,
      warnings,
    };
  } catch (err) {
    return {
      mintAddress,
      tokenProgram: "Unknown",
      decimals: 6,
      supplyUi: 0,
      mintAuthority: null,
      freezeAuthority: null,
      dangerousExtensions: [],
      top10HolderPct: null,
      largestAccountsCount: 0,
      rpcLatencyMs: Date.now() - start,
      warnings: [`Solana RPC lookup degraded: ${err instanceof Error ? err.message : "timeout"}`],
    };
  }
}

/**
 * Queries real Jupiter V6 executable routing quotes across 4 order clip sizes ($250 to $25,000 USDC)
 * to measure true on-chain price impact, with a transparent constant-product depth fallback.
 */
export async function fetchSlippageCurve(
  targetMint: string,
  priceUsd: number,
  reserveUsd: number,
  decimals: number
): Promise<SlippagePoint[]> {
  const sizes = [250, 1_000, 5_000, 25_000];

  const results = await Promise.all(
    sizes.map(async (tradeSizeUsd): Promise<SlippagePoint> => {
      // USDC has 6 decimals; if target IS USDC, zero impact
      if (targetMint === USDC_MINT) {
        return {
          tradeSizeUsd,
          priceImpactPct: 0.01,
          estimatedOutputTokens: tradeSizeUsd,
          routeSource: "jupiter-v6",
          routeLabel: "Direct USDC",
        };
      }

      const rawUsdcIn = Math.round(tradeSizeUsd * 1_000_000);
      try {
        const jupUrl = `https://lite-api.jup.ag/swap/v1/quote?inputMint=${USDC_MINT}&outputMint=${encodeURIComponent(
          targetMint
        )}&amount=${rawUsdcIn}&slippageBps=500`;
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 4500);
        const res = await fetch(jupUrl, {
          headers: { Accept: "application/json" },
          signal: controller.signal,
        });
        clearTimeout(timer);

        if (res.ok) {
          const q = (await res.json()) as {
            outAmount?: string;
            priceImpactPct?: string;
            routePlan?: Array<{ swapInfo?: { label?: string } }>;
          };
          if (q.outAmount) {
            const impactPct = Math.abs(parseFloat(q.priceImpactPct || "0")) * 100;
            const outTokens = Number(q.outAmount) / Math.pow(10, decimals);
            const labels = (q.routePlan || [])
              .map((r) => r.swapInfo?.label)
              .filter(Boolean)
              .slice(0, 2)
              .join(" → ");
            return {
              tradeSizeUsd,
              priceImpactPct: Math.round(impactPct * 100) / 100,
              estimatedOutputTokens: outTokens,
              routeSource: "jupiter-v6",
              routeLabel: labels || "Jupiter V6",
            };
          }
        }
      } catch {
        // fallback cleanly to AMM reserve depth model below
      }

      // Transparent constant-product AMM impact model: impact = dx / (R/2 + dx)
      const halfReserve = Math.max(reserveUsd / 2, 100);
      const impact = (tradeSizeUsd / (halfReserve + tradeSizeUsd)) * 100;
      const effectivePrice = priceUsd * (1 + impact / 100);
      return {
        tradeSizeUsd,
        priceImpactPct: Math.round(impact * 100) / 100,
        estimatedOutputTokens: effectivePrice > 0 ? tradeSizeUsd / effectivePrice : 0,
        routeSource: "amm-depth-model",
        routeLabel: "x·y=k Reserve Model",
      };
    })
  );

  return results;
}
