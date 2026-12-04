import { NextResponse } from "next/server";
import {
  fetchPoolOhlcvHours,
  fetchPoolsByTokenMint,
  fetchSingleSolanaPool,
  fetchSolanaTrendingPools,
  fetchTokenOnchainInfo,
} from "@/lib/coingecko";
import {
  computeVolatilityMetrics,
  evaluatePreTradeGuardrail,
  runGuardrailBacktest,
} from "@/lib/quant";
import { auditRoundTripExecution, auditSolanaMint, fetchSlippageCurve } from "@/lib/solana";
import type { AnalysisResponse } from "@/lib/types";

export async function GET(request: Request) {
  try {
    const { searchParams } = new URL(request.url);
    const poolParam = (searchParams.get("pool") || "").trim();
    const mintParam = (searchParams.get("mint") || "").trim();
    const tradeSizeUsd = Math.max(10, Math.min(1_000_000, Number(searchParams.get("tradeSizeUsd") || 2500)));
    const maxSlippagePct = Math.max(0.1, Math.min(25, Number(searchParams.get("maxSlippagePct") || 1.5)));

    let pool;
    let dataSourceMode: AnalysisResponse["dataSourceMode"] = "geckoterminal-public";

    if (poolParam) {
      const single = await fetchSingleSolanaPool(poolParam);
      pool = single.pool;
      dataSourceMode = single.mode;
    } else if (mintParam) {
      const byMint = await fetchPoolsByTokenMint(mintParam);
      if (byMint.pools.length === 0) {
        return NextResponse.json({ error: "No Solana DEX pools found for that mint address." }, { status: 404 });
      }
      pool = byMint.pools[0];
      dataSourceMode = byMint.mode;
    } else {
      const trending = await fetchSolanaTrendingPools();
      if (trending.pools.length === 0) {
        return NextResponse.json({ error: "No trending Solana pools returned." }, { status: 502 });
      }
      pool = trending.pools[0];
      dataSourceMode = trending.mode;
    }

    const [ohlcvRes, altPoolsRes, rawSolanaAudit, cgTokenInfo] = await Promise.all([
      fetchPoolOhlcvHours(pool.poolAddress, 120).catch(() => ({ candles: [], mode: dataSourceMode })),
      pool.baseTokenAddress
        ? fetchPoolsByTokenMint(pool.baseTokenAddress).catch(() => ({ pools: [], mode: dataSourceMode }))
        : Promise.resolve({ pools: [], mode: dataSourceMode }),
      auditSolanaMint(pool.baseTokenAddress),
      pool.baseTokenAddress ? fetchTokenOnchainInfo(pool.baseTokenAddress) : Promise.resolve(null),
    ]);

    // Fuse Solana Mainnet RPC audit with CoinGecko Onchain /tokens/{mint}/info so
    // >100k-holder tokens (JUP, BONK, WIF) never degrade to "Top-10 Holders: N/A"
    const solanaAudit = {
      ...rawSolanaAudit,
      decimals:
        rawSolanaAudit.tokenProgram !== "Unknown"
          ? rawSolanaAudit.decimals
          : (cgTokenInfo?.decimals ?? rawSolanaAudit.decimals),
      top10HolderPct: rawSolanaAudit.top10HolderPct ?? cgTokenInfo?.top10HolderPct ?? null,
      holderCount: cgTokenInfo?.holdersCount ?? rawSolanaAudit.holderCount ?? null,
      gtScore: cgTokenInfo?.gtScore ?? null,
      holderSource:
        rawSolanaAudit.top10HolderPct !== null
          ? ("solana-rpc" as const)
          : cgTokenInfo?.top10HolderPct !== null && cgTokenInfo?.top10HolderPct !== undefined
            ? ("coingecko-onchain" as const)
            : null,
      mintAuthority:
        rawSolanaAudit.tokenProgram !== "Unknown"
          ? rawSolanaAudit.mintAuthority
          : cgTokenInfo?.mintAuthorityActive
            ? "active-via-coingecko-onchain"
            : null,
      freezeAuthority:
        rawSolanaAudit.tokenProgram !== "Unknown"
          ? rawSolanaAudit.freezeAuthority
          : cgTokenInfo?.freezeAuthorityActive
            ? "active-via-coingecko-onchain"
            : null,
    };

    const [slippageCurve, roundTrip] = await Promise.all([
      fetchSlippageCurve(pool.baseTokenAddress, pool.priceUsd, pool.reserveUsd, solanaAudit.decimals),
      auditRoundTripExecution(pool.baseTokenAddress, pool.priceUsd, pool.reserveUsd, solanaAudit.decimals, 1000),
    ]);

    const volatility = computeVolatilityMetrics(
      ohlcvRes.candles,
      pool.reserveUsd,
      pool.volume24hUsd,
      pool.buys24h,
      pool.sells24h
    );

    const guardrail = evaluatePreTradeGuardrail({
      pool,
      solanaAudit,
      volatility,
      slippageCurve,
      roundTrip,
      tradeSizeUsd,
      maxSlippagePct,
    });

    const backtest = runGuardrailBacktest(
      ohlcvRes.candles,
      10_000,
      4.5,
      Math.max(10, Math.min(600, roundTrip.roundTripCostBps))
    );

    const alternativePools = altPoolsRes.pools
      .filter((p) => p.poolAddress !== pool.poolAddress)
      .slice(0, 5);

    const payload: AnalysisResponse = {
      generatedAt: new Date().toISOString(),
      dataSourceMode: ohlcvRes.mode || dataSourceMode,
      pool,
      alternativePools,
      candles: ohlcvRes.candles,
      solanaAudit,
      slippageCurve,
      roundTrip,
      volatility,
      guardrail,
      backtest,
    };

    return NextResponse.json(payload);
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Analysis failed" },
      { status: 502 }
    );
  }
}
