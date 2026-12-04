import { describe, expect, it } from "vitest";
import {
  computeSafeMaxClipUsd,
  computeVolatilityMetrics,
  erf,
  evaluatePreTradeGuardrail,
  interpolateSlippage,
  normalCdf,
  runGuardrailBacktest,
  simulateClmmPosition,
} from "./quant";
import type { OhlcvCandle, PoolCandidate, SolanaMintAudit } from "./types";

describe("TailGuard quantitative math engine", () => {
  it("computes erf and normalCdf accurately", () => {
    expect(erf(0)).toBeCloseTo(0, 6);
    expect(normalCdf(0)).toBeCloseTo(0.5, 6);
    expect(normalCdf(1.959964)).toBeCloseTo(0.975, 4);
    expect(normalCdf(-1.959964)).toBeCloseTo(0.025, 4);
  });

  it("computes realized volatility, VaR, and max drawdown from hourly OHLCV", () => {
    const candles: OhlcvCandle[] = Array.from({ length: 48 }, (_, i) => {
      const base = 100 * Math.exp(0.02 * Math.sin(i / 3) - (i > 30 ? 0.15 : 0));
      return {
        timestamp: 1700000000 + i * 3600,
        open: base,
        high: base * 1.02,
        low: base * 0.98,
        close: base,
        volume: 5000,
      };
    });

    const m = computeVolatilityMetrics(candles, 250_000, 500_000, 600, 400);
    expect(m.candleCount).toBe(48);
    expect(m.hourlyVolPct).toBeGreaterThan(0);
    expect(m.annualizedVolPct).toBeGreaterThan(m.dailyVolPct);
    expect(m.var99DailyPct).toBeGreaterThanOrEqual(m.var95DailyPct);
    expect(m.maxDrawdownPct).toBeGreaterThan(10);
    expect(m.volumeToTvlRatio).toBeCloseTo(2.0, 2);
    expect(m.buyPressurePct).toBeCloseTo(60.0, 2);
  });

  it("computes exact CLMM IL = 0% at 0% shock and negative IL under price moves", () => {
    const sim = simulateClmmPosition({
      currentPriceUsd: 100,
      lowerPct: -20,
      upperPct: 25,
      depositUsd: 10_000,
      horizonDays: 7,
      feeTierBps: 25,
      reserveUsd: 500_000,
      volume24hUsd: 400_000,
      annualizedVolPct: 90,
    });

    expect(sim.capitalEfficiencyMultiplier).toBeGreaterThan(4);
    expect(sim.outOfRangeProbPct).toBeGreaterThan(0);
    expect(sim.outOfRangeProbPct).toBeLessThan(100);

    const zeroShock = sim.curve.find((p) => p.shockPct === 0);
    expect(zeroShock).toBeDefined();
    expect(zeroShock!.ilPct).toBeCloseTo(0, 2);
    expect(zeroShock!.inRange).toBe(true);

    const crashShock = sim.curve.find((p) => p.shockPct === -50);
    expect(crashShock!.ilPct).toBeLessThan(-5);
    expect(crashShock!.inRange).toBe(false);
  });

  it("blocks trades when Freeze Authority is active or slippage breaches user limit", () => {
    const pool: PoolCandidate = {
      id: "solana_test",
      poolAddress: "Pool111",
      name: "TEST / SOL",
      dex: "Raydium",
      baseTokenAddress: "Mint111",
      baseSymbol: "TEST",
      quoteTokenAddress: "So11111111111111111111111111111111111111112",
      quoteSymbol: "SOL",
      priceUsd: 1.0,
      reserveUsd: 500_000,
      volume24hUsd: 250_000,
      priceChange24hPct: 5,
      fdvUsd: 10_000_000,
      buys24h: 120,
      sells24h: 100,
      poolCreatedAt: null,
    };

    const unsafeAudit: SolanaMintAudit = {
      mintAddress: "Mint111",
      tokenProgram: "SPL Token",
      decimals: 6,
      supplyUi: 10_000_000,
      mintAuthority: null,
      freezeAuthority: "EvilFreezeAuth111",
      dangerousExtensions: [],
      top10HolderPct: 22,
      largestAccountsCount: 10,
      rpcLatencyMs: 90,
      warnings: ["Freeze authority is active"],
    };

    const vol = computeVolatilityMetrics([], 500_000, 250_000, 120, 100);
    const ev = evaluatePreTradeGuardrail({
      pool,
      solanaAudit: unsafeAudit,
      volatility: vol,
      slippageCurve: [{ tradeSizeUsd: 1000, priceImpactPct: 0.4, estimatedOutputTokens: 996, routeSource: "jupiter-v6", routeLabel: "Raydium" }],
      tradeSizeUsd: 1000,
      maxSlippagePct: 1.5,
    });

    expect(ev.verdict).toBe("BLOCK");
    expect(ev.checks.find((c) => c.id === "mint-freeze")?.status).toBe("BLOCK");
  });

  it("runs zero-lookahead guardrail stress backtest cleanly", () => {
    const prices = [10, 10.2, 10.1, 10.3, 9.8, 9.1, 8.2, 7.0, 6.5, 6.6, 6.8, 7.0];
    const candles: OhlcvCandle[] = prices.map((p, i) => ({
      timestamp: 1700000000 + i * 3600,
      open: p,
      high: p * 1.01,
      low: p * 0.99,
      close: p,
      volume: 1000,
    }));

    const bt = runGuardrailBacktest(candles, 10_000, 3.0, 50);
    expect(bt.points.length).toBe(prices.length);
    expect(bt.blockedHoursCount).toBeGreaterThan(0);
    expect(bt.guardedMaxDrawdownPct).toBeLessThanOrEqual(bt.unguardedMaxDrawdownPct);
    expect(bt.walkForwardFolds.length).toBe(3);
    expect(bt.bootstrap.paths).toBe(500);
    expect(bt.bootstrap.blockHours).toBe(6);
    expect(bt.twoXFrictionFinalUsd).toBeLessThanOrEqual(bt.guardedFinalUsd);
  });

  it("blocks honeypot / asymmetric sell-tax tokens via roundTrip guardrail", () => {
    const pool: PoolCandidate = {
      id: "solana_hp",
      poolAddress: "PoolHP",
      name: "TRAP / SOL",
      dex: "Raydium",
      baseTokenAddress: "MintHP",
      baseSymbol: "TRAP",
      quoteTokenAddress: "So11111111111111111111111111111111111111112",
      quoteSymbol: "SOL",
      priceUsd: 0.5,
      reserveUsd: 500_000,
      volume24hUsd: 250_000,
      priceChange24hPct: 12,
      fdvUsd: 5_000_000,
      buys24h: 150,
      sells24h: 5,
      poolCreatedAt: null,
    };
    const cleanAudit: SolanaMintAudit = {
      mintAddress: "MintHP",
      tokenProgram: "SPL Token",
      decimals: 6,
      supplyUi: 10_000_000,
      mintAuthority: null,
      freezeAuthority: null,
      dangerousExtensions: [],
      top10HolderPct: 18,
      largestAccountsCount: 10,
      rpcLatencyMs: 50,
      warnings: [],
    };
    const ev = evaluatePreTradeGuardrail({
      pool,
      solanaAudit: cleanAudit,
      volatility: computeVolatilityMetrics([], 500_000, 250_000, 150, 5),
      slippageCurve: [{ tradeSizeUsd: 1000, priceImpactPct: 0.3, estimatedOutputTokens: 1994, routeSource: "jupiter-v6", routeLabel: "Raydium" }],
      roundTrip: {
        probeUsd: 1000,
        buyImpactPct: 0.3,
        sellImpactPct: 45.0,
        roundTripCostBps: 4530,
        asymmetryPct: 44.7,
        coingeckoVsJupiterBps: 12,
        honeypotFlag: true,
        source: "jupiter-v6",
        detail: "Severe round-trip loss (4530 bps) or sell asymmetry (44.70%) detected on Jupiter V6.",
      },
      tradeSizeUsd: 1000,
      maxSlippagePct: 1.5,
    });
    expect(ev.verdict).toBe("BLOCK");
    expect(ev.checks.find((c) => c.id === "execution-slippage")?.status).toBe("BLOCK");
  });

  it("computes exact Uniswap V3 CLMM capital efficiency and curve-consistent Safe Max Clip", () => {
    const sim = simulateClmmPosition({
      currentPriceUsd: 100,
      lowerPct: -20,
      upperPct: 25,
      depositUsd: 10_000,
      horizonDays: 7,
      feeTierBps: 25,
      reserveUsd: 1_000_000,
      volume24hUsd: 500_000,
      annualizedVolPct: 80,
    });
    // Exact Uniswap V3 whitepaper formula at [-20%, +25%] (Pa=80, Pb=125): 2 / (2 - 2*sqrt(0.8)) ≈ 9.47x
    expect(sim.capitalEfficiencyMultiplier).toBeCloseTo(9.47, 1);

    const curve = [
      { tradeSizeUsd: 250, priceImpactPct: 0.1, estimatedOutputTokens: 250, routeSource: "jupiter-v6" as const, routeLabel: "Jup" },
      { tradeSizeUsd: 1000, priceImpactPct: 0.4, estimatedOutputTokens: 996, routeSource: "jupiter-v6" as const, routeLabel: "Jup" },
      { tradeSizeUsd: 5000, priceImpactPct: 1.2, estimatedOutputTokens: 4940, routeSource: "jupiter-v6" as const, routeLabel: "Jup" },
      { tradeSizeUsd: 25000, priceImpactPct: 3.2, estimatedOutputTokens: 24200, routeSource: "jupiter-v6" as const, routeLabel: "Jup" },
    ];
    const safeClip = computeSafeMaxClipUsd(curve, 500_000, 1.5);
    expect(safeClip).toBeCloseTo(8000, 0);
    expect(interpolateSlippage(curve, safeClip, 500_000)).toBeCloseTo(1.5, 2);
  });
});
