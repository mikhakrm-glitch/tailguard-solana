import type { RoundTripAudit, SlippagePoint, SolanaMintAudit } from "./types";

const DEFAULT_SOLANA_RPC = "https://api.mainnet-beta.solana.com";
const USDC_MINT = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
const SPL_TOKEN_PROGRAM = "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA";
const TOKEN_2022_PROGRAM = "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb";

const rpcMintCache = new Map<string, { expiresAt: number; value: SolanaMintAudit }>();
const RPC_TTL_MS = 60_000;

async function rpcCall<T>(method: string, params: unknown[]): Promise<T> {
  const rpcUrl = (process.env.SOLANA_RPC_URL || DEFAULT_SOLANA_RPC).trim();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 4500);
  try {
    const res = await fetch(rpcUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
      signal: controller.signal,
    });
    if (!res.ok) {
      throw new Error(`Solana RPC HTTP ${res.status}`);
    }
    const json = (await res.json()) as { result?: T; error?: { message: string } };
    if (json.error) {
      throw new Error(`Solana RPC error: ${json.error.message}`);
    }
    return json.result as T;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Live Solana Mainnet RPC Mint & Whale Concentration Audit:
 * - Checks SPL Token vs Token-2022 program ownership
 * - Reads Mint Authority, Freeze Authority, decimals, supply
 * - Flags dangerous Token-2022 extensions (permanentDelegate, transferFeeConfig, transferHook, nonTransferable)
 * - Computes Top-10 Holder Concentration via getTokenLargestAccounts
 */
export async function auditSolanaMint(mintAddress: string): Promise<SolanaMintAudit> {
  const cached = rpcMintCache.get(mintAddress);
  if (cached && Date.now() < cached.expiresAt) {
    return cached.value;
  }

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
    let holderSource: SolanaMintAudit["holderSource"] = null;
    if (accounts.length > 0 && rawSupply > 0) {
      const top10Sum = accounts.slice(0, 10).reduce((acc, a) => acc + Number(a.amount || 0), 0);
      top10HolderPct = Math.min(100, Math.round((top10Sum / rawSupply) * 10_000) / 100);
      holderSource = "solana-rpc";
      if (top10HolderPct >= 50) {
        warnings.push(`Top-10 token accounts hold ${top10HolderPct.toFixed(1)}% of total supply.`);
      }
    }

    const result: SolanaMintAudit = {
      mintAddress,
      tokenProgram,
      decimals,
      supplyUi,
      mintAuthority,
      freezeAuthority,
      dangerousExtensions,
      top10HolderPct,
      holderCount: null,
      gtScore: null,
      holderSource,
      largestAccountsCount: accounts.length,
      rpcLatencyMs: Date.now() - start,
      warnings,
    };
    rpcMintCache.set(mintAddress, { expiresAt: Date.now() + RPC_TTL_MS, value: result });
    return result;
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
      holderCount: null,
      gtScore: null,
      holderSource: null,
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

/**
 * Live Round-Trip Buy -> Sell Execution Audit via Jupiter V6 (USDC -> Token -> USDC):
 * Detects asymmetric sell-tax / hidden Token-2022 transfer fees / one-way honeypots
 * and measures live CoinGecko Mid vs Jupiter Executable Price Divergence (bps).
 */
export async function auditRoundTripExecution(
  targetMint: string,
  coingeckoPriceUsd: number,
  reserveUsd: number,
  decimals: number,
  probeUsd = 1_000
): Promise<RoundTripAudit> {
  if (targetMint === USDC_MINT) {
    return {
      probeUsd,
      buyImpactPct: 0.01,
      sellImpactPct: 0.01,
      roundTripCostBps: 2,
      asymmetryPct: 0,
      coingeckoVsJupiterBps: 0,
      honeypotFlag: false,
      source: "jupiter-v6",
      detail: "Direct USDC quote — zero asymmetric sell risk.",
    };
  }

  const rawUsdcIn = Math.round(probeUsd * 1_000_000);
  try {
    const c1 = new AbortController();
    const t1 = setTimeout(() => c1.abort(), 4500);
    const buyRes = await fetch(
      `https://lite-api.jup.ag/swap/v1/quote?inputMint=${USDC_MINT}&outputMint=${encodeURIComponent(
        targetMint
      )}&amount=${rawUsdcIn}&slippageBps=500`,
      { headers: { Accept: "application/json" }, signal: c1.signal }
    );
    clearTimeout(t1);

    if (buyRes.ok) {
      const buyQ = (await buyRes.json()) as { outAmount?: string; priceImpactPct?: string };
      if (buyQ.outAmount && Number(buyQ.outAmount) > 0) {
        const buyImpactPct = Math.abs(parseFloat(buyQ.priceImpactPct || "0")) * 100;
        const tokensBought = Number(buyQ.outAmount) / Math.pow(10, decimals);
        const jupExecPrice = tokensBought > 0 ? probeUsd / tokensBought : coingeckoPriceUsd;
        const coingeckoVsJupiterBps =
          coingeckoPriceUsd > 0
            ? Math.round((Math.abs(jupExecPrice - coingeckoPriceUsd) / coingeckoPriceUsd) * 10_000)
            : 0;

        // Immediately quote selling exact outAmount back to USDC
        const c2 = new AbortController();
        const t2 = setTimeout(() => c2.abort(), 4500);
        const sellRes = await fetch(
          `https://lite-api.jup.ag/swap/v1/quote?inputMint=${encodeURIComponent(
            targetMint
          )}&outputMint=${USDC_MINT}&amount=${buyQ.outAmount}&slippageBps=500`,
          { headers: { Accept: "application/json" }, signal: c2.signal }
        );
        clearTimeout(t2);

        if (!sellRes.ok) {
          return {
            probeUsd,
            buyImpactPct: Math.round(buyImpactPct * 100) / 100,
            sellImpactPct: 100,
            roundTripCostBps: 10_000,
            asymmetryPct: 100,
            coingeckoVsJupiterBps,
            honeypotFlag: true,
            source: "jupiter-v6",
            detail: "Sell route unavailable on Jupiter after Buy quote — potential one-way honeypot or illiquid exit.",
          };
        }

        const sellQ = (await sellRes.json()) as { outAmount?: string; priceImpactPct?: string };
        const usdcBack = sellQ.outAmount ? Number(sellQ.outAmount) / 1_000_000 : 0;
        const sellImpactPct = Math.abs(parseFloat(sellQ.priceImpactPct || "0")) * 100;
        const roundTripCostBps = Math.max(0, Math.round(((probeUsd - usdcBack) / probeUsd) * 10_000));
        const asymmetryPct = Math.round(Math.max(0, sellImpactPct - buyImpactPct) * 100) / 100;
        const honeypotFlag = usdcBack <= 0 || roundTripCostBps >= 1_500 || asymmetryPct >= 8;

        return {
          probeUsd,
          buyImpactPct: Math.round(buyImpactPct * 100) / 100,
          sellImpactPct: Math.round(sellImpactPct * 100) / 100,
          roundTripCostBps,
          asymmetryPct,
          coingeckoVsJupiterBps,
          honeypotFlag,
          source: "jupiter-v6",
          detail: honeypotFlag
            ? `Severe round-trip loss (${roundTripCostBps} bps) or sell asymmetry (${asymmetryPct.toFixed(2)}%) detected on Jupiter V6.`
            : `Symmetric Jupiter V6 exit verified: $${probeUsd} → $${usdcBack.toFixed(2)} (${roundTripCostBps} bps round-trip).`,
        };
      }
    }
  } catch {
    // transparent reserve depth fallback below
  }

  const halfReserve = Math.max(reserveUsd / 2, 100);
  const oneWayPct = (probeUsd / (halfReserve + probeUsd)) * 100;
  const rtBps = Math.min(9_500, Math.round(oneWayPct * 2 * 100) + 50);
  return {
    probeUsd,
    buyImpactPct: Math.round(oneWayPct * 100) / 100,
    sellImpactPct: Math.round(oneWayPct * 100) / 100,
    roundTripCostBps: rtBps,
    asymmetryPct: 0,
    coingeckoVsJupiterBps: 0,
    honeypotFlag: false,
    source: "amm-depth-model",
    detail: `Estimated ${rtBps} bps round-trip cost via x·y=k reserve model (Jupiter public quote rate-limited).`,
  };
}
