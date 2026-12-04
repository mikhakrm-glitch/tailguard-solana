"use client";

import type { BacktestSummary, ClmmSimulation, OhlcvCandle } from "@/lib/types";

function fmtPrice(p: number): string {
  if (p >= 1000) return `$${p.toLocaleString("en-US", { maximumFractionDigits: 1 })}`;
  if (p >= 1) return `$${p.toFixed(3)}`;
  if (p >= 0.01) return `$${p.toFixed(4)}`;
  return `$${p.toPrecision(4)}`;
}

export function OhlcvVolatilityChart({
  candles,
  dailyVolPct,
}: {
  candles: OhlcvCandle[];
  dailyVolPct: number;
}) {
  if (candles.length < 2) {
    return (
      <div className="flex h-56 items-center justify-center rounded-xl border border-[#1B2842] bg-[#090E1A] text-sm text-slate-400">
        Insufficient OHLCV history for this newly launched pool.
      </div>
    );
  }

  const W = 760;
  const H = 240;
  const padL = 68;
  const padR = 18;
  const padT = 18;
  const padB = 28;
  const plotW = W - padL - padR;
  const plotH = H - padT - padB;

  const prices = candles.map((c) => c.close);
  const minP = Math.min(...candles.map((c) => c.low)) * 0.99;
  const maxP = Math.max(...candles.map((c) => c.high)) * 1.01;
  const span = Math.max(maxP - minP, 1e-12);

  const xOf = (i: number) => padL + (i / (candles.length - 1)) * plotW;
  const yOf = (p: number) => padT + plotH - ((p - minP) / span) * plotH;

  const linePath = candles
    .map((c, i) => `${i === 0 ? "M" : "L"} ${xOf(i).toFixed(1)} ${yOf(c.close).toFixed(1)}`)
    .join(" ");

  const areaPath = `${linePath} L ${xOf(candles.length - 1).toFixed(1)} ${(padT + plotH).toFixed(1)} L ${padL} ${(padT + plotH).toFixed(1)} Z`;

  const last = candles[candles.length - 1];
  const sigmaFactor = Math.min(0.45, (dailyVolPct / 100) * 0.5);
  const upperBandY = yOf(Math.min(maxP, last.close * (1 + sigmaFactor)));
  const lowerBandY = yOf(Math.max(minP, last.close * (1 - sigmaFactor)));

  return (
    <div className="w-full overflow-hidden rounded-xl border border-[#1B2842] bg-[#080D18] p-3">
      <div className="mb-2 flex items-center justify-between text-xs">
        <span className="font-mono-num uppercase tracking-wider text-slate-400">
          CoinGecko Hourly OHLCV ({candles.length}h) · ±0.5σ Daily Band
        </span>
        <span className="font-mono-num font-semibold text-[#14F195]">
          Last: {fmtPrice(last.close)}
        </span>
      </div>
      <svg viewBox={`0 0 ${W} ${H}`} className="h-52 w-full" role="img" aria-label="CoinGecko hourly OHLCV price and volatility chart">
        <defs>
          <linearGradient id="tgArea" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#22D3EE" stopOpacity="0.25" />
            <stop offset="100%" stopColor="#22D3EE" stopOpacity="0.0" />
          </linearGradient>
        </defs>

        {/* Horizontal gridlines */}
        {[0, 0.33, 0.66, 1].map((t) => {
          const y = padT + t * plotH;
          const pVal = maxP - t * span;
          return (
            <g key={t}>
              <line x1={padL} y1={y} x2={W - padR} y2={y} stroke="#17233B" strokeWidth="1" />
              <text x={padL - 8} y={y + 4} textAnchor="end" fill="#64748B" fontSize="10.5" fontFamily="Consolas, monospace">
                {fmtPrice(pVal)}
              </text>
            </g>
          );
        })}

        {/* Volatility band around latest price */}
        <rect
          x={padL}
          y={Math.min(upperBandY, lowerBandY)}
          width={plotW}
          height={Math.max(2, Math.abs(lowerBandY - upperBandY))}
          fill="#14F195"
          fillOpacity="0.06"
        />

        <path d={areaPath} fill="url(#tgArea)" />
        <path d={linePath} fill="none" stroke="#22D3EE" strokeWidth="2.5" strokeLinejoin="round" />

        <circle cx={xOf(candles.length - 1)} cy={yOf(last.close)} r="4.5" fill="#14F195" stroke="#070A12" strokeWidth="2" />

        {/* X labels */}
        <text x={padL} y={H - 6} fill="#64748B" fontSize="10.5" fontFamily="Consolas, monospace">
          -{candles.length}h
        </text>
        <text x={padL + plotW / 2} y={H - 6} textAnchor="middle" fill="#64748B" fontSize="10.5" fontFamily="Consolas, monospace">
          -{Math.round(candles.length / 2)}h
        </text>
        <text x={W - padR} y={H - 6} textAnchor="end" fill="#14F195" fontSize="10.5" fontFamily="Consolas, monospace">
          NOW
        </text>
      </svg>
    </div>
  );
}

export function ClmmPayoffChart({ sim }: { sim: ClmmSimulation }) {
  const W = 760;
  const H = 250;
  const padL = 62;
  const padR = 20;
  const padT = 20;
  const padB = 30;
  const plotW = W - padL - padR;
  const plotH = H - padT - padB;

  const allVals = sim.curve.flatMap((c) => [c.netPnlPct, c.ilPct, 0]);
  const minY = Math.min(-25, ...allVals) * 1.08;
  const maxY = Math.max(15, ...allVals) * 1.08;
  const spanY = Math.max(maxY - minY, 1);

  const xOf = (i: number) => padL + (i / (sim.curve.length - 1)) * plotW;
  const yOf = (v: number) => padT + plotH - ((v - minY) / spanY) * plotH;

  const netPath = sim.curve
    .map((p, i) => `${i === 0 ? "M" : "L"} ${xOf(i).toFixed(1)} ${yOf(p.netPnlPct).toFixed(1)}`)
    .join(" ");
  const ilPath = sim.curve
    .map((p, i) => `${i === 0 ? "M" : "L"} ${xOf(i).toFixed(1)} ${yOf(p.ilPct).toFixed(1)}`)
    .join(" ");

  const inRangeIndices = sim.curve.map((p, i) => (p.inRange ? i : -1)).filter((i) => i >= 0);
  const rx1 = inRangeIndices.length > 0 ? xOf(inRangeIndices[0]) : padL;
  const rx2 = inRangeIndices.length > 0 ? xOf(inRangeIndices[inRangeIndices.length - 1]) : padL;

  return (
    <div className="w-full overflow-hidden rounded-xl border border-[#1B2842] bg-[#080D18] p-3">
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2 text-xs">
        <span className="font-mono-num uppercase tracking-wider text-slate-400">
          CLMM Payoff Curve ({sim.horizonDays}d Horizon) — Net P&amp;L vs Pure IL
        </span>
        <div className="flex items-center gap-4 font-mono-num">
          <span className="text-[#14F195]">━ Net P&amp;L (Fees − IL)</span>
          <span className="text-[#FB7185]">╌ Pure IL (%)</span>
        </div>
      </div>
      <svg viewBox={`0 0 ${W} ${H}`} className="h-56 w-full" role="img" aria-label="CLMM Impermanent Loss and Net P&L curve">
        {/* In-range shaded zone */}
        <rect x={rx1} y={padT} width={Math.max(4, rx2 - rx1)} height={plotH} fill="#14F195" fillOpacity="0.08" />

        {/* Zero line */}
        <line x1={padL} y1={yOf(0)} x2={W - padR} y2={yOf(0)} stroke="#334155" strokeWidth="1.2" strokeDasharray="4 4" />
        <text x={padL - 8} y={yOf(0) + 4} textAnchor="end" fill="#94A3B8" fontSize="10.5" fontFamily="Consolas, monospace">
          0%
        </text>
        <text x={padL - 8} y={padT + 8} textAnchor="end" fill="#14F195" fontSize="10.5" fontFamily="Consolas, monospace">
          +{maxY.toFixed(0)}%
        </text>
        <text x={padL - 8} y={padT + plotH} textAnchor="end" fill="#FB7185" fontSize="10.5" fontFamily="Consolas, monospace">
          {minY.toFixed(0)}%
        </text>

        <path d={ilPath} fill="none" stroke="#FB7185" strokeWidth="2" strokeDasharray="5 4" />
        <path d={netPath} fill="none" stroke="#14F195" strokeWidth="2.8" strokeLinejoin="round" />

        {sim.curve.map((pt, i) => (
          <g key={pt.shockPct}>
            <circle
              cx={xOf(i)}
              cy={yOf(pt.netPnlPct)}
              r="3.2"
              fill={pt.inRange ? "#14F195" : "#F5B73B"}
            />
            {i % 2 === 0 && (
              <text x={xOf(i)} y={H - 8} textAnchor="middle" fill="#64748B" fontSize="10" fontFamily="Consolas, monospace">
                {pt.shockPct > 0 ? `+${pt.shockPct}%` : `${pt.shockPct}%`}
              </text>
            )}
          </g>
        ))}
      </svg>
    </div>
  );
}

export function BacktestEquityChart({ backtest }: { backtest: BacktestSummary }) {
  if (backtest.points.length < 2) {
    return (
      <div className="flex h-52 items-center justify-center rounded-xl border border-[#1B2842] bg-[#090E1A] text-sm text-slate-400">
        Not enough hourly candles for stress backtest.
      </div>
    );
  }

  const W = 760;
  const H = 240;
  const padL = 68;
  const padR = 18;
  const padT = 18;
  const padB = 28;
  const plotW = W - padL - padR;
  const plotH = H - padT - padB;

  const vals = backtest.points.flatMap((p) => [p.unguardedEquity, p.guardedEquity]);
  const minV = Math.min(...vals) * 0.98;
  const maxV = Math.max(...vals) * 1.02;
  const span = Math.max(maxV - minV, 1);

  const xOf = (i: number) => padL + (i / (backtest.points.length - 1)) * plotW;
  const yOf = (v: number) => padT + plotH - ((v - minV) / span) * plotH;

  const uPath = backtest.points
    .map((p, i) => `${i === 0 ? "M" : "L"} ${xOf(i).toFixed(1)} ${yOf(p.unguardedEquity).toFixed(1)}`)
    .join(" ");
  const gPath = backtest.points
    .map((p, i) => `${i === 0 ? "M" : "L"} ${xOf(i).toFixed(1)} ${yOf(p.guardedEquity).toFixed(1)}`)
    .join(" ");

  return (
    <div className="w-full overflow-hidden rounded-xl border border-[#1B2842] bg-[#080D18] p-3">
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2 text-xs">
        <span className="font-mono-num uppercase tracking-wider text-slate-400">
          Zero-Lookahead Historical Stress Backtest ($10,000 Paper Capital)
        </span>
        <div className="flex items-center gap-4 font-mono-num">
          <span className="text-[#14F195]">━ TailGuard Protected</span>
          <span className="text-slate-400">╌ Unguarded Hold</span>
        </div>
      </div>
      <svg viewBox={`0 0 ${W} ${H}`} className="h-52 w-full" role="img" aria-label="Historical stress backtest equity curve">
        {[0, 0.5, 1].map((t) => {
          const y = padT + t * plotH;
          const v = maxV - t * span;
          return (
            <g key={t}>
              <line x1={padL} y1={y} x2={W - padR} y2={y} stroke="#17233B" strokeWidth="1" />
              <text x={padL - 8} y={y + 4} textAnchor="end" fill="#64748B" fontSize="10.5" fontFamily="Consolas, monospace">
                ${Math.round(v).toLocaleString("en-US")}
              </text>
            </g>
          );
        })}

        {/* Highlight blocked hours */}
        {backtest.points.map((pt, i) =>
          pt.blocked ? (
            <rect
              key={pt.timestamp}
              x={xOf(i) - 2}
              y={padT}
              width="4"
              height={plotH}
              fill="#F5B73B"
              fillOpacity="0.14"
            />
          ) : null
        )}

        <path d={uPath} fill="none" stroke="#94A3B8" strokeWidth="2" strokeDasharray="5 4" />
        <path d={gPath} fill="none" stroke="#14F195" strokeWidth="2.8" strokeLinejoin="round" />

        <text x={padL} y={H - 6} fill="#64748B" fontSize="10.5" fontFamily="Consolas, monospace">
          START ($10k)
        </text>
        <text x={W - padR} y={H - 6} textAnchor="end" fill="#14F195" fontSize="10.5" fontFamily="Consolas, monospace">
          END ({backtest.blockedHoursCount}h circuit-breaker active)
        </text>
      </svg>
    </div>
  );
}
