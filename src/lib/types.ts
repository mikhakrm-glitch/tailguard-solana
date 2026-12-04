export interface OhlcvCandle {
  timestamp: number; // unix seconds
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

export interface PoolCandidate {
  id: string;
  poolAddress: string;
  name: string;
  dex: string;
  baseTokenAddress: string;
  baseSymbol: string;
  quoteTokenAddress: string;
  quoteSymbol: string;
  priceUsd: number;
  reserveUsd: number;
  volume24hUsd: number;
  priceChange24hPct: number;
  fdvUsd: number | null;
  buys24h: number;
  sells24h: number;
  poolCreatedAt: string | null;
}

export interface SolanaMintAudit {
  mintAddress: string;
  tokenProgram: "SPL Token" | "Token-2022" | "Unknown";
  decimals: number;
  supplyUi: number;
  mintAuthority: string | null;
  freezeAuthority: string | null;
  dangerousExtensions: string[];
  top10HolderPct: number | null;
  holderCount?: number | null;
  gtScore?: number | null;
  holderSource?: "solana-rpc" | "coingecko-onchain" | null;
  largestAccountsCount: number;
  rpcLatencyMs: number;
  warnings: string[];
}

export interface SlippagePoint {
  tradeSizeUsd: number;
  priceImpactPct: number;
  estimatedOutputTokens: number;
  routeSource: "jupiter-v6" | "amm-depth-model";
  routeLabel: string;
}

export interface RoundTripAudit {
  probeUsd: number;
  buyImpactPct: number;
  sellImpactPct: number;
  roundTripCostBps: number;
  asymmetryPct: number;
  coingeckoVsJupiterBps: number;
  honeypotFlag: boolean;
  source: "jupiter-v6" | "amm-depth-model";
  detail: string;
}

export interface VolatilityMetrics {
  candleCount: number;
  hourlyVolPct: number;
  dailyVolPct: number;
  annualizedVolPct: number;
  atr14Pct: number;
  recommendedStopPct: number;
  var95DailyPct: number;
  var99DailyPct: number;
  cvar95DailyPct: number;
  maxDrawdownPct: number;
  volumeToTvlRatio: number;
  buyPressurePct: number;
}

export interface ClmmPoint {
  shockPct: number;
  priceUsd: number;
  ilPct: number;
  feeYieldPct: number;
  netPnlPct: number;
  netPnlUsd: number;
  inRange: boolean;
}

export interface ClmmSimulation {
  currentPriceUsd: number;
  lowerPriceUsd: number;
  upperPriceUsd: number;
  depositUsd: number;
  horizonDays: number;
  feeTierBps: number;
  capitalEfficiencyMultiplier: number;
  estimatedDailyFeeAprPct: number;
  outOfRangeProbPct: number;
  recommended1Sigma: { lower: number; upper: number };
  recommended2Sigma: { lower: number; upper: number };
  curve: ClmmPoint[];
}

export interface GuardrailCheck {
  id: string;
  label: string;
  category: "Solana On-Chain" | "CoinGecko Market" | "Execution";
  status: "PASS" | "CAUTION" | "BLOCK";
  score: number;
  maxScore: number;
  detail: string;
}

export interface GuardrailEvaluation {
  totalScore: number; // 0..100
  verdict: "PASS" | "CAUTION" | "BLOCK";
  safeMaxClipUsd: number;
  checks: GuardrailCheck[];
}

export interface BacktestPoint {
  timestamp: number;
  priceUsd: number;
  unguardedEquity: number;
  guardedEquity: number;
  blocked: boolean;
}

export interface WalkForwardFold {
  fold: number;
  unguardedReturnPct: number;
  guardedReturnPct: number;
  blockedHours: number;
}

export interface BlockBootstrapSummary {
  paths: number;
  blockHours: number;
  probPositivePct: number;
  p05ReturnPct: number;
  p50ReturnPct: number;
  p95ReturnPct: number;
  p95MaxDrawdownPct: number;
}

export interface BacktestSummary {
  initialCapitalUsd: number;
  roundTripFrictionBps: number;
  unguardedFinalUsd: number;
  guardedFinalUsd: number;
  twoXFrictionFinalUsd: number;
  unguardedMaxDrawdownPct: number;
  guardedMaxDrawdownPct: number;
  blockedHoursCount: number;
  dailyKillSwitchTriggers: number;
  walkForwardFolds: WalkForwardFold[];
  bootstrap: BlockBootstrapSummary;
  points: BacktestPoint[];
}

export interface AnalysisResponse {
  generatedAt: string;
  dataSourceMode: "coingecko-pro" | "coingecko-demo" | "geckoterminal-public";
  pool: PoolCandidate;
  alternativePools: PoolCandidate[];
  candles: OhlcvCandle[];
  solanaAudit: SolanaMintAudit;
  slippageCurve: SlippagePoint[];
  roundTrip: RoundTripAudit;
  volatility: VolatilityMetrics;
  guardrail: GuardrailEvaluation;
  backtest: BacktestSummary;
}
