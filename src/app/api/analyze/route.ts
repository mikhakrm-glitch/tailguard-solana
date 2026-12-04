import { NextResponse } from "next/server";
import {
  fetchPoolOhlcvHours,
  fetchPoolsByTokenMint,
  fetchSingleSolanaPool,
  fetchSolanaTrendingPools,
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

    const [ohlcvRes, altPoolsRes, solanaAudit] = await Promise.all([
      fetchPoolOhlcvHours(pool.poolAddress, 120).catch(() => ({ candles: [], mode: dataSourceMode })),
      pool.baseTokenAddress
        ? fetchPoolsByTokenMint(pool.baseTokenAddress).catch(() => ({ pools: [], mode: dataSourceMode }))
        : Promise.resolve({ pools: [], mode: dataSourceMode }),
      auditSolanaMint(pool.baseTokenAddress),
    ]);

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
