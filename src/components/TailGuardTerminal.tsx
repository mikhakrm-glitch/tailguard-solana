"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Activity,
  AlertTriangle,
  ArrowUpRight,
  CheckCircle2,
  Cpu,
  Layers,
  RefreshCw,
  Search,
  Shield,
  ShieldAlert,
  Sliders,
} from "lucide-react";
import { simulateClmmPosition } from "@/lib/quant";
import { registerTailGuardWebMcpTools } from "@/lib/webmcp";
import type { AnalysisResponse, PoolCandidate } from "@/lib/types";
import { BacktestEquityChart, ClmmPayoffChart, OhlcvVolatilityChart } from "./QuantCharts";
import { WalletGuardrailCommit } from "./WalletGuardrailCommit";

const QUICK_MINTS = [
  { label: "JUP", mint: "JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN" },
  { label: "BONK", mint: "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263" },
  { label: "WIF", mint: "EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm" },
  { label: "FARTCOIN", mint: "9BB6NFEcjBCtnNLFko2FqVQBq8HHM13kCyYcdQbgpump" },
  { label: "PYTH", mint: "HZ1JovNiVvGrGNiiYvEozEVgZ58xaU3RKwX8eACQBCt3" },
  { label: "RAY", mint: "4k3Dyjzvzp8eMZWUXbBCjEvwSkkk59S5iCNLY3QrkX6R" },
];

function fmtUsd(v: number): string {
  if (v >= 1_000_000_000) return `$${(v / 1_000_000_000).toFixed(2)}B`;
  if (v >= 1_000_000) return `$${(v / 1_000_000).toFixed(2)}M`;
  if (v >= 1_000) return `$${(v / 1_000).toFixed(1)}K`;
  return `$${v.toFixed(2)}`;
}

function fmtPrice(p: number): string {
  if (p >= 100) return `$${p.toFixed(2)}`;
  if (p >= 1) return `$${p.toFixed(4)}`;
  if (p >= 0.001) return `$${p.toFixed(6)}`;
  return `$${p.toPrecision(4)}`;
}

export function TailGuardTerminal() {
  const [pools, setPools] = useState<PoolCandidate[]>([]);
  const [searchQuery, setSearchQuery] = useState("");
  const [analysis, setAnalysis] = useState<AnalysisResponse | null>(null);
  const [loadingPools, setLoadingPools] = useState(true);
  const [loadingAnalysis, setLoadingAnalysis] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Interactive Risk & LP Controls
  const [tradeSizeUsd, setTradeSizeUsd] = useState(2500);
  const [maxSlippagePct, setMaxSlippagePct] = useState(1.5);
  const [activeTab, setActiveTab] = useState<"audit" | "clmm" | "slippage" | "backtest">("audit");

  // CLMM Interactive Sliders
  const [lpDepositUsd, setLpDepositUsd] = useState(5000);
  const [lpLowerPct, setLpLowerPct] = useState(-20);
  const [lpUpperPct, setLpUpperPct] = useState(25);
  const [lpHorizonDays, setLpHorizonDays] = useState(7);
  const [lpFeeTierBps, setLpFeeTierBps] = useState(25);
  const [webMcpState, setWebMcpState] = useState<{ active: boolean; source: string }>({
    active: false,
    source: "ready",
  });
  const [showWebMcpModal, setShowWebMcpModal] = useState(false);
  const [webMcpTestOutput, setWebMcpTestOutput] = useState<string | null>(null);

  const latestAnalysisRef = useRef<AnalysisResponse | null>(null);
  latestAnalysisRef.current = analysis;

  const runAnalysis = useCallback(
    async (opts: { pool?: string; mint?: string; size?: number; slip?: number } = {}) => {
      setLoadingAnalysis(true);
      setErrorMsg(null);
      try {
        const qs = new URLSearchParams();
        if (opts.pool) qs.set("pool", opts.pool);
        if (opts.mint) qs.set("mint", opts.mint);
        qs.set("tradeSizeUsd", String(opts.size ?? tradeSizeUsd));
        qs.set("maxSlippagePct", String(opts.slip ?? maxSlippagePct));
        const res = await fetch(`/api/analyze?${qs.toString()}`);
        const json = await res.json();
        if (!res.ok) throw new Error(json.error || "Failed to analyze pool");
        setAnalysis(json as AnalysisResponse);
      } catch (e) {
        setErrorMsg(e instanceof Error ? e.message : "Unexpected analysis error");
      } finally {
        setLoadingAnalysis(false);
      }
    },
    [tradeSizeUsd, maxSlippagePct]
  );

  const loadPools = useCallback(async (q = "") => {
    setLoadingPools(true);
    try {
      const url = q ? `/api/pools?q=${encodeURIComponent(q)}` : "/api/pools";
      const res = await fetch(url);
      const json = await res.json();
      if (res.ok && Array.isArray(json.pools)) {
        setPools(json.pools);
        return json.pools as PoolCandidate[];
      }
    } catch {
      // handled gracefully
    } finally {
      setLoadingPools(false);
    }
    return [];
  }, []);

  useEffect(() => {
    void (async () => {
      await loadPools();
      await runAnalysis({ mint: QUICK_MINTS[0].mint });
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Register Imperative WebMCP Tools (document.modelContext / navigator.modelContext)
  useEffect(() => {
    const reg = registerTailGuardWebMcpTools([
      {
        name: "search_solana_pools",
        description: "Search live Solana DEX pools via CoinGecko Onchain API by symbol or SPL mint address.",
        inputSchema: {
          type: "object",
          properties: {
            query: { type: "string", description: "Token symbol (e.g. JUP, BONK, WIF) or SPL mint address." },
          },
          required: ["query"],
        },
        execute: async (args) => {
          const q = String(args.query || "").trim();
          setSearchQuery(q);
          const found = await loadPools(q);
          return { count: found.length, pools: found.slice(0, 8) };
        },
      },
      {
        name: "audit_solana_pool",
        description:
          "Run TailGuard's 5-factor pre-trade guardrail audit (CoinGecko OHLCV VaR + Solana RPC Mint/Freeze/Token-2022 + Top-10 holders + Jupiter V6 slippage).",
        inputSchema: {
          type: "object",
          properties: {
            mint: { type: "string", description: "Solana SPL mint address." },
            poolAddress: { type: "string", description: "Optional Solana DEX pool address." },
            tradeSizeUsd: { type: "number", description: "Intended order clip in USD (default 2500)." },
            maxSlippagePct: { type: "number", description: "Maximum allowed slippage % (default 1.5)." },
          },
        },
        execute: async (args) => {
          const size = typeof args.tradeSizeUsd === "number" ? args.tradeSizeUsd : tradeSizeUsd;
          const slip = typeof args.maxSlippagePct === "number" ? args.maxSlippagePct : maxSlippagePct;
          setTradeSizeUsd(size);
          setMaxSlippagePct(slip);
          const qs = new URLSearchParams({ tradeSizeUsd: String(size), maxSlippagePct: String(slip) });
          if (typeof args.poolAddress === "string" && args.poolAddress) qs.set("pool", args.poolAddress);
          else if (typeof args.mint === "string" && args.mint) qs.set("mint", args.mint);
          const res = await fetch(`/api/analyze?${qs.toString()}`);
          const data = (await res.json()) as AnalysisResponse;
          if (res.ok) {
            setAnalysis(data);
            setActiveTab("audit");
          }
          return data;
        },
      },
      {
        name: "simulate_clmm_lp",
        description: "Simulate Concentrated Liquidity (CLMM) Impermanent Loss, Capital Efficiency, and Out-of-Range probability on the active Solana pool.",
        inputSchema: {
          type: "object",
          properties: {
            depositUsd: { type: "number" },
            lowerPct: { type: "number" },
            upperPct: { type: "number" },
            horizonDays: { type: "number" },
            feeTierBps: { type: "number" },
          },
        },
        execute: async (args) => {
          const dep = typeof args.depositUsd === "number" ? args.depositUsd : lpDepositUsd;
          const low = typeof args.lowerPct === "number" ? args.lowerPct : lpLowerPct;
          const high = typeof args.upperPct === "number" ? args.upperPct : lpUpperPct;
          const days = typeof args.horizonDays === "number" ? args.horizonDays : lpHorizonDays;
          const bps = typeof args.feeTierBps === "number" ? args.feeTierBps : lpFeeTierBps;
          setLpDepositUsd(dep);
          setLpLowerPct(low);
          setLpUpperPct(high);
          setLpHorizonDays(days);
          setLpFeeTierBps(bps);
          setActiveTab("clmm");
          const cur = latestAnalysisRef.current;
          if (!cur) return { error: "No pool loaded yet." };
          return simulateClmmPosition({
            currentPriceUsd: cur.pool.priceUsd,
            lowerPct: low,
            upperPct: high,
            depositUsd: dep,
            horizonDays: days,
            feeTierBps: bps,
            reserveUsd: cur.pool.reserveUsd,
            volume24hUsd: cur.pool.volume24hUsd,
            annualizedVolPct: Math.max(15, cur.volatility.annualizedVolPct),
          });
        },
      },
      {
        name: "switch_terminal_tab",
        description: "Switch the visible TailGuard terminal panel tab (audit, clmm, slippage, backtest).",
        inputSchema: {
          type: "object",
          properties: { tab: { type: "string", enum: ["audit", "clmm", "slippage", "backtest"] } },
          required: ["tab"],
        },
        execute: async (args) => {
          const t = String(args.tab || "audit");
          if (t === "audit" || t === "clmm" || t === "slippage" || t === "backtest") {
            setActiveTab(t);
            return { ok: true, activeTab: t };
          }
          return { ok: false, error: "Invalid tab name" };
        },
      },
      {
        name: "get_active_analysis",
        description: "Return the currently displayed TailGuard guardrail verdict, VaR, Solana mint audit, and slippage curve as JSON.",
        inputSchema: { type: "object", properties: {} },
        execute: async () => latestAnalysisRef.current ?? { status: "loading" },
      },
    ]);
    setWebMcpState({ active: reg.active, source: reg.source });
    return () => reg.cleanup();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const clmmSim = useMemo(() => {
    if (!analysis) return null;
    return simulateClmmPosition({
      currentPriceUsd: analysis.pool.priceUsd,
      lowerPct: lpLowerPct,
      upperPct: lpUpperPct,
      depositUsd: lpDepositUsd,
      horizonDays: lpHorizonDays,
      feeTierBps: lpFeeTierBps,
      reserveUsd: analysis.pool.reserveUsd,
      volume24hUsd: analysis.pool.volume24hUsd,
      annualizedVolPct: Math.max(15, analysis.volatility.annualizedVolPct),
    });
  }, [analysis, lpLowerPct, lpUpperPct, lpDepositUsd, lpHorizonDays, lpFeeTierBps]);

  async function handleSearchSubmit(e: React.FormEvent) {
    e.preventDefault();
    const q = searchQuery.trim();
    if (!q) return;
    const found = await loadPools(q);
    if (found.length > 0) {
      await runAnalysis({ pool: found[0].poolAddress });
    } else if (/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(q)) {
      await runAnalysis({ mint: q });
    } else {
      setErrorMsg(`No Solana pools found matching "${q}".`);
    }
  }

  const verdictStyle =
    analysis?.guardrail.verdict === "PASS"
      ? "border-[#14F195]/60 bg-[#0A251D] text-[#14F195]"
      : analysis?.guardrail.verdict === "CAUTION"
        ? "border-[#F5B73B]/60 bg-[#271C09] text-[#FCD34D]"
        : "border-[#FB7185]/60 bg-[#2C101A] text-[#FDA4AF]";

  return (
    <div className="mx-auto max-w-[1440px] px-4 py-6 sm:px-6 lg:px-8">
      {/* Top Bar */}
      <header className="mb-6 flex flex-wrap items-center justify-between gap-4 border-b border-[#1B2842] pb-5">
        <div>
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl border border-[#14F195]/50 bg-[#0B251D]">
              <Shield className="h-5 w-5 text-[#14F195]" />
            </div>
            <div>
              <h1 className="text-xl font-extrabold tracking-tight text-white sm:text-2xl">
                TailGuard <span className="text-[#14F195]">Terminal</span>
              </h1>
              <p className="text-xs text-slate-400">
                Solana Long-Tail Pre-Trade Risk, CLMM LP Range &amp; Circuit-Breaker Guardrail
              </p>
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={() => {
              setWebMcpTestOutput(null);
              setShowWebMcpModal(true);
            }}
            title={
              webMcpState.active
                ? `WebMCP active via ${webMcpState.source} (5 imperative tools + declarative form)`
                : "Inspect TailGuard's 5 structured WebMCP tools & live JSON manifest"
            }
            className="inline-flex cursor-pointer items-center gap-1.5 rounded-full border border-[#A78BFA]/45 bg-[#1B1333] px-3 py-1 font-mono-num text-[11px] font-semibold uppercase tracking-wider text-[#DDD6FE] transition hover:border-[#A78BFA]"
          >
            <Cpu className="h-3.5 w-3.5 text-[#A78BFA]" />
            {webMcpState.active ? "WebMCP Active · 5 Tools" : "WebMCP Ready · 5 Tools"}
          </button>
          <span className="rounded-full border border-[#22D3EE]/40 bg-[#0D2133] px-3 py-1 font-mono-num text-[11px] font-semibold uppercase tracking-wider text-[#7DD3FC]">
            {analysis?.dataSourceMode === "coingecko-pro"
              ? "CoinGecko Analyst API"
              : "CoinGecko Onchain API"}
          </span>
          <a
            href="https://www.coingecko.com/en/api"
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1.5 rounded-full border border-[#14F195]/40 bg-[#0B221A] px-3 py-1 text-xs font-semibold text-[#86EFAC] transition hover:border-[#14F195]"
          >
            Powered by CoinGecko API
            <ArrowUpRight className="h-3.5 w-3.5" />
          </a>
        </div>
      </header>

      {/* Search + Quick Solana Presets + Risk Controls */}
      <section className="mb-6 grid gap-4 lg:grid-cols-12">
        <div className="rounded-2xl border border-[#1B2842] bg-[#0C1220] p-4 lg:col-span-7">
          <form
            onSubmit={handleSearchSubmit}
            className="flex flex-wrap gap-2"
            {...({
              toolname: "audit_solana_token",
              tooldescription:
                "Search and run a full TailGuard pre-trade risk audit on a Solana token symbol, DEX pool, or SPL mint address.",
              toolautosubmit: "true",
            } as Record<string, unknown>)}
          >
            <div className="relative flex-1 min-w-[220px]">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-500" />
              <input
                type="text"
                name="query"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search Solana token symbol, pool, or paste SPL Mint address..."
                aria-label="Search Solana token or paste mint address"
                {...({
                  toolparamdescription: "Solana token symbol (e.g. JUP, BONK, WIF) or Base58 SPL mint address",
                } as Record<string, unknown>)}
                className="w-full rounded-xl border border-[#233354] bg-[#080D18] py-2.5 pl-9 pr-3 text-sm text-white placeholder:text-slate-500 focus:border-[#22D3EE] focus:outline-none"
              />
            </div>
            <button
              type="submit"
              className="rounded-xl bg-[#22D3EE] px-4 py-2.5 text-xs font-bold uppercase tracking-wider text-[#061824] transition hover:bg-[#67E8F9]"
            >
              Audit Pool
            </button>
          </form>

          <div className="mt-3 flex flex-wrap items-center gap-1.5">
            <span className="mr-1 font-mono-num text-[11px] uppercase text-slate-500">Quick Audit:</span>
            <button
              type="button"
              onClick={() => void loadPools("")}
              className="rounded-lg border border-[#243658] bg-[#10182B] px-2.5 py-1 font-mono-num text-xs text-[#7DD3FC] hover:border-[#22D3EE]"
            >
              Trending Pools
            </button>
            {QUICK_MINTS.map((item) => (
              <button
                key={item.label}
                type="button"
                onClick={() => void runAnalysis({ mint: item.mint })}
                className="rounded-lg border border-[#1E2D4A] bg-[#090E1A] px-2.5 py-1 font-mono-num text-xs text-slate-300 transition hover:border-[#14F195] hover:text-[#14F195]"
              >
                {item.label}
              </button>
            ))}
          </div>
        </div>

        {/* Order Size & Max Slippage Circuit-Breaker Controls */}
        <div className="rounded-2xl border border-[#1B2842] bg-[#0C1220] p-4 lg:col-span-5">
          <div className="mb-2 flex items-center justify-between">
            <span className="inline-flex items-center gap-1.5 font-mono-num text-xs uppercase tracking-wider text-slate-400">
              <Sliders className="h-3.5 w-3.5 text-[#14F195]" />
              Pre-Trade Guardrail Parameters
            </span>
            <button
              type="button"
              onClick={() =>
                analysis &&
                void runAnalysis({
                  pool: analysis.pool.poolAddress,
                  size: tradeSizeUsd,
                  slip: maxSlippagePct,
                })
              }
              className="inline-flex items-center gap-1 rounded-lg border border-[#14F195]/40 bg-[#0B241C] px-2.5 py-1 font-mono-num text-[11px] font-semibold text-[#14F195] hover:bg-[#10352A]"
            >
              <RefreshCw className="h-3 w-3" /> Recalculate
            </button>
          </div>

          <div className="grid grid-cols-2 gap-4">
            <label className="block">
              <span className="flex justify-between text-xs text-slate-300">
                <span>Order Clip (USD)</span>
                <strong className="font-mono-num text-[#14F195]">${tradeSizeUsd.toLocaleString("en-US")}</strong>
              </span>
              <input
                type="range"
                min={100}
                max={50000}
                step={100}
                value={tradeSizeUsd}
                onChange={(e) => setTradeSizeUsd(Number(e.target.value))}
                className="mt-2 w-full cursor-pointer"
              />
            </label>

            <label className="block">
              <span className="flex justify-between text-xs text-slate-300">
                <span>Max Slippage Ceiling</span>
                <strong className="font-mono-num text-[#22D3EE]">{maxSlippagePct.toFixed(2)}%</strong>
              </span>
              <input
                type="range"
                min={0.25}
                max={5}
                step={0.25}
                value={maxSlippagePct}
                onChange={(e) => setMaxSlippagePct(Number(e.target.value))}
                className="mt-2 w-full cursor-pointer"
              />
            </label>
          </div>
        </div>
      </section>

      {errorMsg && (
        <div className="mb-5 rounded-xl border border-[#FB7185]/60 bg-[#2C101A] px-4 py-3 text-sm text-[#FDA4AF]">
          {errorMsg}
        </div>
      )}

      {/* Main Split Grid: Left Pool Screener (3 cols) + Right Quant Terminal (9 cols) */}
      <div className="grid gap-6 lg:grid-cols-12">
        {/* Left Sidebar: Live Solana Long-Tail Screener */}
        <aside className="rounded-2xl border border-[#1B2842] bg-[#0C1220] p-4 lg:col-span-3">
          <div className="mb-3 flex items-center justify-between">
            <h2 className="font-mono-num text-xs font-bold uppercase tracking-wider text-slate-300">
              Live Solana Pools
            </h2>
            <span className="font-mono-num text-[11px] text-slate-500">
              {loadingPools ? "Loading..." : `${pools.length} live`}
            </span>
          </div>

          <div className="max-h-[680px] space-y-2 overflow-y-auto pr-1">
            {pools.map((p) => {
              const selected = analysis?.pool.poolAddress === p.poolAddress;
              return (
                <button
                  key={p.poolAddress}
                  type="button"
                  onClick={() => void runAnalysis({ pool: p.poolAddress })}
                  className={`w-full rounded-xl border p-3 text-left transition ${
                    selected
                      ? "border-[#14F195] bg-[#0E221D]"
                      : "border-[#19253E] bg-[#080D18] hover:border-[#2B4068]"
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="truncate text-sm font-bold text-white">{p.name}</span>
                    <span
                      className={`font-mono-num text-xs font-semibold ${
                        p.priceChange24hPct >= 0 ? "text-[#14F195]" : "text-[#FB7185]"
                      }`}
                    >
                      {p.priceChange24hPct >= 0 ? "+" : ""}
                      {p.priceChange24hPct.toFixed(1)}%
                    </span>
                  </div>
                  <div className="mt-1.5 flex items-center justify-between font-mono-num text-[11px] text-slate-400">
                    <span>{p.dex}</span>
                    <span>TVL {fmtUsd(p.reserveUsd)}</span>
                  </div>
                  <div className="mt-0.5 flex items-center justify-between font-mono-num text-[11px] text-slate-500">
                    <span>{fmtPrice(p.priceUsd)}</span>
                    <span>24h {fmtUsd(p.volume24hUsd)}</span>
                  </div>
                </button>
              );
            })}
          </div>
        </aside>

        {/* Right Main Quant Terminal */}
        <main className="space-y-5 lg:col-span-9">
          {loadingAnalysis || !analysis ? (
            <div className="flex h-96 flex-col items-center justify-center rounded-2xl border border-[#1B2842] bg-[#0C1220] text-slate-400">
              <Activity className="mb-3 h-7 w-7 animate-pulse text-[#14F195]" />
              <p className="font-mono-num text-sm">
                Auditing CoinGecko OHLCV + Solana RPC Mint/Whales + Jupiter Quotes...
              </p>
            </div>
          ) : (
            <>
              {/* Hero Guardrail Verdict Banner */}
              <div className="rounded-2xl border border-[#1B2842] bg-[#0C1220] p-5">
                <div className="flex flex-wrap items-start justify-between gap-4">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <h2 className="text-2xl font-extrabold text-white">{analysis.pool.name}</h2>
                      <span className="rounded-lg border border-[#253759] bg-[#10182B] px-2.5 py-0.5 font-mono-num text-xs text-[#7DD3FC]">
                        {analysis.pool.dex}
                      </span>
                      <span className="rounded-lg border border-[#253759] bg-[#10182B] px-2.5 py-0.5 font-mono-num text-xs text-slate-300">
                        {analysis.solanaAudit.tokenProgram}
                      </span>
                    </div>
                    <p className="mt-1 font-mono-num text-xs text-slate-400">
                      Mint: {analysis.solanaAudit.mintAddress} · RPC {analysis.solanaAudit.rpcLatencyMs}ms
                      {analysis.solanaAudit.holderCount
                        ? ` · ${analysis.solanaAudit.holderCount.toLocaleString("en-US")} Holders`
                        : ""}
                      {" · "}
                      <span className="text-[#14F195]">
                        Live {new Date(analysis.generatedAt).toISOString().slice(11, 19)} UTC
                      </span>
                    </p>
                  </div>

                  <div className={`flex items-center gap-3 rounded-2xl border px-4 py-2.5 ${verdictStyle}`}>
                    {analysis.guardrail.verdict === "PASS" ? (
                      <CheckCircle2 className="h-6 w-6" />
                    ) : analysis.guardrail.verdict === "CAUTION" ? (
                      <AlertTriangle className="h-6 w-6" />
                    ) : (
                      <ShieldAlert className="h-6 w-6" />
                    )}
                    <div>
                      <div className="font-mono-num text-[11px] uppercase tracking-wider opacity-80">
                        Pre-Trade Verdict
                      </div>
                      <div className="font-mono-num text-xl font-black">
                        {analysis.guardrail.verdict} · {analysis.guardrail.totalScore}/100
                      </div>
                    </div>
                  </div>
                </div>

                {/* Top 5 Quantitative KPIs */}
                <div className="mt-5 grid grid-cols-2 gap-3 sm:grid-cols-5">
                  <div className="rounded-xl border border-[#18253E] bg-[#080D18] p-3">
                    <div className="font-mono-num text-[11px] uppercase text-slate-500">Spot Price</div>
                    <div className="mt-1 font-mono-num text-lg font-bold text-white">
                      {fmtPrice(analysis.pool.priceUsd)}
                    </div>
                  </div>
                  <div className="rounded-xl border border-[#18253E] bg-[#080D18] p-3">
                    <div className="font-mono-num text-[11px] uppercase text-slate-500">Safe Max Clip</div>
                    <div className="mt-1 font-mono-num text-lg font-bold text-[#14F195]">
                      {fmtUsd(analysis.guardrail.safeMaxClipUsd)}
                    </div>
                  </div>
                  <div className="rounded-xl border border-[#18253E] bg-[#080D18] p-3">
                    <div className="font-mono-num text-[11px] uppercase text-slate-500">95% Daily VaR</div>
                    <div className="mt-1 font-mono-num text-lg font-bold text-[#F5B73B]">
                      -{analysis.volatility.var95DailyPct.toFixed(1)}%
                    </div>
                  </div>
                  <div className="rounded-xl border border-[#18253E] bg-[#080D18] p-3">
                    <div className="font-mono-num text-[11px] uppercase text-slate-500">Ann. Volatility</div>
                    <div className="mt-1 font-mono-num text-lg font-bold text-[#22D3EE]">
                      {analysis.volatility.annualizedVolPct.toFixed(0)}%
                    </div>
                  </div>
                  <div className="rounded-xl border border-[#18253E] bg-[#080D18] p-3">
                    <div className="font-mono-num text-[11px] uppercase text-slate-500">Top-10 Holders</div>
                    <div className="mt-1 font-mono-num text-lg font-bold text-slate-200">
                      {analysis.solanaAudit.top10HolderPct !== null
                        ? `${analysis.solanaAudit.top10HolderPct.toFixed(1)}%`
                        : "Distributed"}
                    </div>
                  </div>
                </div>
              </div>

              {/* Navigation Tabs */}
              <div className="flex flex-wrap gap-2" role="tablist" aria-label="Quant Terminal Sections">
                {(
                  [
                    ["audit", "1. Pre-Trade Risk & OHLCV"],
                    ["clmm", "2. CLMM LP Range & IL Planner"],
                    ["slippage", "3. Jupiter Slippage & Pools"],
                    ["backtest", "4. Stress Backtest"],
                  ] as const
                ).map(([id, label]) => (
                  <button
                    key={id}
                    type="button"
                    role="tab"
                    aria-selected={activeTab === id}
                    onClick={() => setActiveTab(id)}
                    className={`rounded-xl border px-4 py-2 font-mono-num text-xs font-bold transition ${
                      activeTab === id
                        ? "border-[#14F195] bg-[#0D251E] text-[#14F195]"
                        : "border-[#1B2842] bg-[#0C1220] text-slate-400 hover:text-white"
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>

              {/* TAB 1: PRE-TRADE AUDIT + OHLCV */}
              {activeTab === "audit" && (
                <div className="space-y-4">
                  <OhlcvVolatilityChart
                    candles={analysis.candles}
                    dailyVolPct={analysis.volatility.dailyVolPct}
                  />

                  <div className="rounded-2xl border border-[#1B2842] bg-[#0C1220] p-4">
                    <h3 className="mb-3 font-mono-num text-xs font-bold uppercase tracking-wider text-slate-300">
                      Deterministic 5-Factor Circuit-Breaker Breakdown (100 Points)
                    </h3>
                    <div className="space-y-2.5">
                      {analysis.guardrail.checks.map((chk) => (
                        <div
                          key={chk.id}
                          className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#18253E] bg-[#080D18] p-3"
                        >
                          <div className="max-w-2xl">
                            <div className="flex items-center gap-2">
                              <span className="font-mono-num text-[10px] uppercase text-slate-500">
                                {chk.category}
                              </span>
                              <span className="text-sm font-bold text-white">{chk.label}</span>
                            </div>
                            <p className="mt-0.5 text-xs text-slate-400">{chk.detail}</p>
                          </div>
                          <div className="flex items-center gap-2.5 font-mono-num text-xs">
                            <span className="text-slate-300">
                              {chk.score}/{chk.maxScore}
                            </span>
                            <span
                              className={`rounded-lg px-2.5 py-1 font-bold ${
                                chk.status === "PASS"
                                  ? "bg-[#0B2A20] text-[#14F195]"
                                  : chk.status === "CAUTION"
                                    ? "bg-[#2C2009] text-[#FCD34D]"
                                    : "bg-[#31111C] text-[#FDA4AF]"
                              }`}
                            >
                              {chk.status}
                            </span>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                </div>
              )}

              {/* TAB 2: CLMM LP RANGE & IL PLANNER */}
              {activeTab === "clmm" && clmmSim && (
                <div className="space-y-4">
                  <div className="grid gap-4 rounded-2xl border border-[#1B2842] bg-[#0C1220] p-4 sm:grid-cols-2 lg:grid-cols-4">
                    <label className="block">
                      <span className="flex justify-between text-xs text-slate-300">
                        <span>LP Deposit</span>
                        <strong className="font-mono-num text-[#14F195]">${lpDepositUsd.toLocaleString("en-US")}</strong>
                      </span>
                      <input
                        type="range"
                        min={500}
                        max={100000}
                        step={500}
                        value={lpDepositUsd}
                        onChange={(e) => setLpDepositUsd(Number(e.target.value))}
                        className="mt-2 w-full"
                      />
                    </label>
                    <label className="block">
                      <span className="flex justify-between text-xs text-slate-300">
                        <span>Lower Bound</span>
                        <strong className="font-mono-num text-[#FB7185]">{lpLowerPct}%</strong>
                      </span>
                      <input
                        type="range"
                        min={-75}
                        max={-5}
                        step={5}
                        value={lpLowerPct}
                        onChange={(e) => setLpLowerPct(Number(e.target.value))}
                        className="mt-2 w-full"
                      />
                    </label>
                    <label className="block">
                      <span className="flex justify-between text-xs text-slate-300">
                        <span>Upper Bound</span>
                        <strong className="font-mono-num text-[#14F195]">+{lpUpperPct}%</strong>
                      </span>
                      <input
                        type="range"
                        min={5}
                        max={150}
                        step={5}
                        value={lpUpperPct}
                        onChange={(e) => setLpUpperPct(Number(e.target.value))}
                        className="mt-2 w-full"
                      />
                    </label>
                    <label className="block">
                      <span className="flex justify-between text-xs text-slate-300">
                        <span>Horizon / Fee Tier</span>
                        <strong className="font-mono-num text-[#22D3EE]">
                          {lpHorizonDays}d · {(lpFeeTierBps / 100).toFixed(2)}%
                        </strong>
                      </span>
                      <div className="mt-2 flex gap-1.5">
                        {[1, 7, 30].map((d) => (
                          <button
                            key={d}
                            type="button"
                            onClick={() => setLpHorizonDays(d)}
                            className={`flex-1 rounded-lg border py-1 font-mono-num text-xs ${
                              lpHorizonDays === d
                                ? "border-[#22D3EE] bg-[#0D2536] text-[#7DD3FC]"
                                : "border-[#1E2D4A] bg-[#080D18] text-slate-400"
                            }`}
                          >
                            {d}d
                          </button>
                        ))}
                        <button
                          type="button"
                          onClick={() => setLpFeeTierBps((b) => (b === 25 ? 100 : 25))}
                          className="rounded-lg border border-[#1E2D4A] bg-[#080D18] px-2 py-1 font-mono-num text-xs text-[#F5B73B]"
                        >
                          {(lpFeeTierBps / 100).toFixed(2)}%
                        </button>
                      </div>
                    </label>
                  </div>

                  <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                    <div className="rounded-xl border border-[#18253E] bg-[#0C1220] p-3">
                      <div className="font-mono-num text-[11px] uppercase text-slate-500">Capital Efficiency</div>
                      <div className="mt-1 font-mono-num text-xl font-bold text-[#14F195]">
                        {clmmSim.capitalEfficiencyMultiplier}x
                      </div>
                    </div>
                    <div className="rounded-xl border border-[#18253E] bg-[#0C1220] p-3">
                      <div className="font-mono-num text-[11px] uppercase text-slate-500">Est. Fee APR</div>
                      <div className="mt-1 font-mono-num text-xl font-bold text-[#22D3EE]">
                        {clmmSim.estimatedDailyFeeAprPct.toFixed(1)}%
                      </div>
                    </div>
                    <div className="rounded-xl border border-[#18253E] bg-[#0C1220] p-3">
                      <div className="font-mono-num text-[11px] uppercase text-slate-500">
                        Out-of-Range Prob ({lpHorizonDays}d)
                      </div>
                      <div className="mt-1 font-mono-num text-xl font-bold text-[#F5B73B]">
                        {clmmSim.outOfRangeProbPct.toFixed(1)}%
                      </div>
                    </div>
                    <div className="rounded-xl border border-[#18253E] bg-[#0C1220] p-3">
                      <div className="font-mono-num text-[11px] uppercase text-slate-500">±1σ Volatility Range</div>
                      <div className="mt-1 font-mono-num text-xs font-bold text-slate-200">
                        {fmtPrice(clmmSim.recommended1Sigma.lower)} – {fmtPrice(clmmSim.recommended1Sigma.upper)}
                      </div>
                    </div>
                  </div>

                  <ClmmPayoffChart sim={clmmSim} />
                </div>
              )}

              {/* TAB 3: JUPITER SLIPPAGE & MULTI-POOL TABLE */}
              {activeTab === "slippage" && (
                <div className="space-y-4">
                  {/* Round-Trip Buy vs Sell Asymmetry & Honeypot/Sell-Tax Guard */}
                  <div
                    className={`rounded-2xl border p-4 ${
                      analysis.roundTrip.honeypotFlag
                        ? "border-[#FB7185]/70 bg-[#2C101A]"
                        : "border-[#1B2842] bg-[#0C1220]"
                    }`}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div>
                        <div className="font-mono-num text-xs font-bold uppercase tracking-wider text-[#22D3EE]">
                          Live Round-Trip Buy → Sell Asymmetry &amp; Honeypot Probe (${analysis.roundTrip.probeUsd} USDC)
                        </div>
                        <p className="mt-1 text-xs text-slate-300">{analysis.roundTrip.detail}</p>
                      </div>
                      <span
                        className={`rounded-lg px-3 py-1 font-mono-num text-xs font-bold ${
                          analysis.roundTrip.honeypotFlag
                            ? "bg-[#FB7185] text-[#2A0610]"
                            : "bg-[#0B2A20] text-[#14F195]"
                        }`}
                      >
                        {analysis.roundTrip.honeypotFlag ? "EXIT TRAP / HIGH TAX" : "SYMMETRIC EXIT OK"}
                      </span>
                    </div>
                    <div className="mt-3 grid grid-cols-2 gap-2.5 sm:grid-cols-4 font-mono-num">
                      <div className="rounded-xl border border-[#18253E] bg-[#080D18] p-2.5">
                        <div className="text-[10px] uppercase text-slate-500">Round-Trip Cost</div>
                        <div className="mt-0.5 text-sm font-bold text-white">{analysis.roundTrip.roundTripCostBps} bps</div>
                      </div>
                      <div className="rounded-xl border border-[#18253E] bg-[#080D18] p-2.5">
                        <div className="text-[10px] uppercase text-slate-500">Buy / Sell Impact</div>
                        <div className="mt-0.5 text-sm font-bold text-[#14F195]">
                          {analysis.roundTrip.buyImpactPct.toFixed(2)}% / {analysis.roundTrip.sellImpactPct.toFixed(2)}%
                        </div>
                      </div>
                      <div className="rounded-xl border border-[#18253E] bg-[#080D18] p-2.5">
                        <div className="text-[10px] uppercase text-slate-500">Sell Asymmetry</div>
                        <div className="mt-0.5 text-sm font-bold text-[#F5B73B]">
                          +{analysis.roundTrip.asymmetryPct.toFixed(2)}%
                        </div>
                      </div>
                      <div className="rounded-xl border border-[#18253E] bg-[#080D18] p-2.5">
                        <div className="text-[10px] uppercase text-slate-500">CG vs Jupiter Lag</div>
                        <div className="mt-0.5 text-sm font-bold text-[#22D3EE]">
                          {analysis.roundTrip.coingeckoVsJupiterBps} bps
                        </div>
                      </div>
                    </div>
                  </div>

                  <div className="rounded-2xl border border-[#1B2842] bg-[#0C1220] p-4">
                    <h3 className="mb-3 font-mono-num text-xs font-bold uppercase tracking-wider text-slate-300">
                      Executable Solana Slippage Curve (USDC → {analysis.pool.baseSymbol})
                    </h3>
                    <div tabIndex={0} role="region" aria-label="Solana executable slippage curve table" className="table-wrapper">
                      <table className="w-full border-collapse text-left text-sm">
                        <thead>
                          <tr className="border-b border-[#1E2E4A] bg-[#0A101D] font-mono-num text-xs uppercase text-slate-400">
                            <th scope="col" className="px-3 py-2.5">Clip Size (USD)</th>
                            <th scope="col" className="px-3 py-2.5">Price Impact</th>
                            <th scope="col" className="px-3 py-2.5">Est. Output</th>
                            <th scope="col" className="px-3 py-2.5">Routing Engine</th>
                            <th scope="col" className="px-3 py-2.5">Guardrail Status</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-[#152036] font-mono-num text-xs">
                          {analysis.slippageCurve.map((pt) => {
                            const ok = pt.priceImpactPct <= maxSlippagePct;
                            return (
                              <tr key={pt.tradeSizeUsd} className="hover:bg-[#10192D]">
                                <th scope="row" className="px-3 py-2.5 font-bold text-white">
                                  ${pt.tradeSizeUsd.toLocaleString("en-US")}
                                </th>
                                <td className={`px-3 py-2.5 font-bold ${ok ? "text-[#14F195]" : "text-[#FB7185]"}`}>
                                  {pt.priceImpactPct.toFixed(2)}%
                                </td>
                                <td className="px-3 py-2.5 text-slate-300">
                                  {pt.estimatedOutputTokens.toLocaleString("en-US", { maximumFractionDigits: 2 })}{" "}
                                  {analysis.pool.baseSymbol}
                                </td>
                                <td className="px-3 py-2.5 text-slate-400">
                                  {pt.routeLabel} ({pt.routeSource})
                                </td>
                                <td className="px-3 py-2.5">
                                  <span
                                    className={`rounded-md px-2 py-0.5 font-bold ${
                                      ok ? "bg-[#0B2A20] text-[#14F195]" : "bg-[#31111C] text-[#FDA4AF]"
                                    }`}
                                  >
                                    {ok ? "WITHIN LIMIT" : "BREACHES LIMIT"}
                                  </span>
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  </div>

                  {analysis.alternativePools.length > 0 && (
                    <div className="rounded-2xl border border-[#1B2842] bg-[#0C1220] p-4">
                      <h3 className="mb-3 inline-flex items-center gap-2 font-mono-num text-xs font-bold uppercase tracking-wider text-slate-300">
                        <Layers className="h-4 w-4 text-[#22D3EE]" />
                        Multi-Pool Fragmentation for {analysis.pool.baseSymbol} (CoinGecko Onchain)
                      </h3>
                      <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                        {analysis.alternativePools.map((alt) => (
                          <button
                            key={alt.poolAddress}
                            type="button"
                            onClick={() => void runAnalysis({ pool: alt.poolAddress })}
                            className="rounded-xl border border-[#1A2842] bg-[#080D18] p-3 text-left transition hover:border-[#22D3EE]"
                          >
                            <div className="text-sm font-bold text-white">{alt.name}</div>
                            <div className="mt-1 font-mono-num text-xs text-slate-400">
                              {alt.dex} · TVL {fmtUsd(alt.reserveUsd)}
                            </div>
                            <div className="mt-0.5 font-mono-num text-xs text-[#22D3EE]">
                              24h Vol {fmtUsd(alt.volume24hUsd)}
                            </div>
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* TAB 4: HISTORICAL STRESS BACKTEST */}
              {activeTab === "backtest" && (
                <div className="space-y-4">
                  <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
                    <div className="rounded-xl border border-[#18253E] bg-[#0C1220] p-3">
                      <div className="font-mono-num text-[11px] uppercase text-slate-500">Unguarded Final</div>
                      <div className="mt-1 font-mono-num text-lg font-bold text-slate-300">
                        ${analysis.backtest.unguardedFinalUsd.toLocaleString("en-US")}
                      </div>
                    </div>
                    <div className="rounded-xl border border-[#18253E] bg-[#0C1220] p-3">
                      <div className="font-mono-num text-[11px] uppercase text-slate-500">
                        TailGuard ({analysis.backtest.roundTripFrictionBps} bps)
                      </div>
                      <div className="mt-1 font-mono-num text-lg font-bold text-[#14F195]">
                        ${analysis.backtest.guardedFinalUsd.toLocaleString("en-US")}
                      </div>
                    </div>
                    <div className="rounded-xl border border-[#18253E] bg-[#0C1220] p-3">
                      <div className="font-mono-num text-[11px] uppercase text-slate-500">2× Friction Stress</div>
                      <div className="mt-1 font-mono-num text-lg font-bold text-[#F5B73B]">
                        ${analysis.backtest.twoXFrictionFinalUsd.toLocaleString("en-US")}
                      </div>
                    </div>
                    <div className="rounded-xl border border-[#18253E] bg-[#0C1220] p-3">
                      <div className="font-mono-num text-[11px] uppercase text-slate-500">Unguarded / Guarded DD</div>
                      <div className="mt-1 font-mono-num text-sm font-bold">
                        <span className="text-[#FB7185]">-{analysis.backtest.unguardedMaxDrawdownPct.toFixed(1)}%</span>
                        <span className="mx-1 text-slate-500">/</span>
                        <span className="text-[#22D3EE]">-{analysis.backtest.guardedMaxDrawdownPct.toFixed(1)}%</span>
                      </div>
                    </div>
                    <div className="rounded-xl border border-[#18253E] bg-[#0C1220] p-3">
                      <div className="font-mono-num text-[11px] uppercase text-slate-500">Wilder ATR(14) · 2×Stop</div>
                      <div className="mt-1 font-mono-num text-sm font-bold text-white">
                        {analysis.volatility.atr14Pct.toFixed(2)}% · -{analysis.volatility.recommendedStopPct.toFixed(1)}%
                      </div>
                    </div>
                  </div>

                  <BacktestEquityChart backtest={analysis.backtest} />

                  {/* 3-Fold Walk-Forward + 500-Path 6h Block Bootstrap */}
                  <div className="grid gap-4 lg:grid-cols-2">
                    <div className="rounded-2xl border border-[#1B2842] bg-[#0C1220] p-4">
                      <h3 className="mb-2.5 font-mono-num text-xs font-bold uppercase tracking-wider text-slate-300">
                        3-Fold Chronological Walk-Forward (Anti-Overfitting)
                      </h3>
                      <div className="grid grid-cols-3 gap-2 font-mono-num text-xs">
                        {analysis.backtest.walkForwardFolds.map((f) => (
                          <div key={f.fold} className="rounded-xl border border-[#18253E] bg-[#080D18] p-2.5">
                            <div className="text-[10px] uppercase text-slate-500">Fold {f.fold}</div>
                            <div className="mt-1 font-bold text-[#14F195]">
                              TG {f.guardedReturnPct >= 0 ? "+" : ""}
                              {f.guardedReturnPct.toFixed(1)}%
                            </div>
                            <div className="text-[11px] text-slate-400">
                              Hold {f.unguardedReturnPct >= 0 ? "+" : ""}
                              {f.unguardedReturnPct.toFixed(1)}%
                            </div>
                            <div className="mt-0.5 text-[10px] text-[#F5B73B]">{f.blockedHours}h blocked</div>
                          </div>
                        ))}
                      </div>
                    </div>

                    <div className="rounded-2xl border border-[#1B2842] bg-[#0C1220] p-4">
                      <h3 className="mb-2.5 font-mono-num text-xs font-bold uppercase tracking-wider text-slate-300">
                        {analysis.backtest.bootstrap.paths}-Path Block Bootstrap ({analysis.backtest.bootstrap.blockHours}h Blocks)
                      </h3>
                      <div className="grid grid-cols-3 gap-2 font-mono-num text-xs">
                        <div className="rounded-xl border border-[#18253E] bg-[#080D18] p-2.5">
                          <div className="text-[10px] uppercase text-slate-500">Prob(Ret &gt; 0%)</div>
                          <div className="mt-1 text-base font-bold text-[#14F195]">
                            {analysis.backtest.bootstrap.probPositivePct.toFixed(1)}%
                          </div>
                        </div>
                        <div className="rounded-xl border border-[#18253E] bg-[#080D18] p-2.5">
                          <div className="text-[10px] uppercase text-slate-500">P05 / P50 / P95</div>
                          <div className="mt-1 text-[11px] font-bold text-slate-200">
                            {analysis.backtest.bootstrap.p05ReturnPct.toFixed(1)}% / {analysis.backtest.bootstrap.p50ReturnPct.toFixed(1)}% / {analysis.backtest.bootstrap.p95ReturnPct.toFixed(1)}%
                          </div>
                        </div>
                        <div className="rounded-xl border border-[#18253E] bg-[#080D18] p-2.5">
                          <div className="text-[10px] uppercase text-slate-500">P95 Worst MaxDD</div>
                          <div className="mt-1 text-base font-bold text-[#FB7185]">
                            -{analysis.backtest.bootstrap.p95MaxDrawdownPct.toFixed(1)}%
                          </div>
                        </div>
                      </div>
                    </div>
                  </div>
                </div>
              )}

              {/* Solana Devnet On-Chain Guardrail Receipt */}
              <WalletGuardrailCommit
                mintAddress={analysis.solanaAudit.mintAddress}
                symbol={analysis.pool.baseSymbol}
                score={analysis.guardrail.totalScore}
                verdict={analysis.guardrail.verdict}
                safeMaxClipUsd={analysis.guardrail.safeMaxClipUsd}
              />
            </>
          )}
        </main>
      </div>

      {/* Built-in Dark-Mode WebMCP Agentic Inspector Modal */}
      {showWebMcpModal && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="TailGuard WebMCP Agentic Tool Inspector"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-xs"
          onClick={() => setShowWebMcpModal(false)}
        >
          <div
            className="max-h-[86vh] w-full max-w-3xl overflow-y-auto rounded-2xl border border-[#A78BFA]/50 bg-[#0A0F1C] p-6 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#1E2D4A] pb-4">
              <div>
                <div className="flex items-center gap-2">
                  <Cpu className="h-5 w-5 text-[#A78BFA]" />
                  <h2 className="font-mono-num text-base font-extrabold uppercase tracking-wider text-white">
                    WebMCP 1.0 Agentic Interface · 5 Structured Tools
                  </h2>
                </div>
                <p className="mt-1 text-xs text-slate-400">
                  Exposes imperative <code className="text-[#DDD6FE]">document.modelContext.registerTool</code> + declarative{" "}
                  <code className="text-[#DDD6FE]">form[toolname=&quot;audit_solana_token&quot;]</code> so AI trading agents audit Solana pools without DOM scraping.
                </p>
              </div>
              <div className="flex items-center gap-2">
                <a
                  href="/.well-known/webmcp.json"
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 rounded-lg border border-[#22D3EE]/40 bg-[#0D2133] px-3 py-1.5 font-mono-num text-xs font-semibold text-[#7DD3FC] hover:border-[#22D3EE]"
                >
                  /.well-known/webmcp.json <ArrowUpRight className="h-3.5 w-3.5" />
                </a>
                <button
                  type="button"
                  onClick={() => setShowWebMcpModal(false)}
                  className="rounded-lg border border-[#253759] bg-[#10182B] px-3 py-1.5 font-mono-num text-xs font-bold text-slate-300 hover:text-white"
                >
                  Close
                </button>
              </div>
            </div>

            <div className="mt-4 grid gap-2.5 sm:grid-cols-2 font-mono-num text-xs">
              {[
                ["search_solana_pools", "Search live Solana DEX pools via CoinGecko Onchain API ({ query })"],
                ["audit_solana_pool", "Run 5-factor pre-trade guardrail audit ({ mint, poolAddress, tradeSizeUsd, maxSlippagePct })"],
                ["simulate_clmm_lp", "Compute exact Uniswap V3 / Raydium CLMM Capital Efficiency, APR & Out-of-Range Prob"],
                ["switch_terminal_tab", "Switch terminal workspace view ({ tab: audit | clmm | slippage | backtest })"],
                ["get_active_analysis", "Return live structured JSON payload of active pool verdict, VaR, RPC & Round-Trip audit"],
              ].map(([name, desc]) => (
                <div key={name} className="rounded-xl border border-[#1B2842] bg-[#070B14] p-3">
                  <div className="font-bold text-[#14F195]">{name}()</div>
                  <div className="mt-1 font-sans text-[11px] text-slate-400">{desc}</div>
                </div>
              ))}
            </div>

            <div className="mt-4 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#1E2D4A] bg-[#070B14] p-3">
              <span className="font-mono-num text-xs text-slate-300">
                Live Agentic Tool Invocation Sandbox:
              </span>
              <button
                type="button"
                onClick={() => {
                  const cur = latestAnalysisRef.current;
                  setWebMcpTestOutput(
                    JSON.stringify(
                      cur
                        ? {
                            tool: "get_active_analysis",
                            status: "ok",
                            generatedAt: cur.generatedAt,
                            pool: cur.pool.name,
                            dataSource: cur.dataSourceMode,
                            verdict: cur.guardrail.verdict,
                            score: `${cur.guardrail.totalScore}/100`,
                            safeMaxClipUsd: cur.guardrail.safeMaxClipUsd,
                            top10HolderPct: cur.solanaAudit.top10HolderPct,
                            holderCount: cur.solanaAudit.holderCount,
                            var95DailyPct: cur.volatility.var95DailyPct,
                            roundTripCostBps: cur.roundTrip.roundTripCostBps,
                          }
                        : { status: "loading" },
                      null,
                      2
                    )
                  );
                }}
                className="rounded-lg bg-[#14F195] px-3.5 py-1.5 font-mono-num text-xs font-extrabold text-[#051B11] transition hover:bg-[#34D399]"
              >
                ▶ Invoke get_active_analysis()
              </button>
            </div>

            {webMcpTestOutput && (
              <pre className="mt-3 max-h-48 overflow-auto rounded-xl border border-[#14F195]/40 bg-[#050811] p-3.5 font-mono-num text-xs leading-relaxed text-[#A7F3D0]">
                {webMcpTestOutput}
              </pre>
            )}
          </div>
        </div>
      )}

      {/* Footer with Mandatory CoinGecko Attribution */}
      <footer className="mt-8 flex flex-wrap items-center justify-between gap-3 border-t border-[#1B2842] pt-5 text-xs text-slate-500">
        <div>
          TailGuard — Built for the Solana Long Tail Hackathon (Trading &amp; Financial Markets Track). Paper &amp; analytical tooling only; not financial advice.
        </div>
        <div className="flex items-center gap-3 font-mono-num">
          <a
            href="https://www.coingecko.com/en/api"
            target="_blank"
            rel="noreferrer"
            className="text-[#86EFAC] hover:underline"
          >
            Market &amp; Onchain Pool Data by CoinGecko API
          </a>
          <span>·</span>
          <span>On-Chain Audits via Solana Mainnet RPC &amp; Jupiter V6</span>
        </div>
      </footer>
    </div>
  );
}
