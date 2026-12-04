# TailGuard — Solana Long-Tail Pre-Trade Risk, CLMM LP Range & Execution Guardrail Terminal

> **Built from Dec 1, 2026 onwards for the [Solana Long Tail Hackathon](https://superteam.fun/earn/hackathon/long-tail) — Track 4: Trading & Financial Markets.**
>
> **Live Production Terminal:** [https://tailguard-solana-psi.vercel.app/](https://tailguard-solana-psi.vercel.app/) · **WebMCP Manifest:** [`/.well-known/webmcp.json`](https://tailguard-solana-psi.vercel.app/.well-known/webmcp.json)
>
> **Market & Onchain Pool Data Powered by [CoinGecko API](https://www.coingecko.com/en/api).**

TailGuard answers the #1 question every Solana long-tail trader and LP faces before clicking Swap or Add Liquidity: **"Are the numbers right, and is the risk handled?"**

Instead of guessing on thin Solana DEX pools, TailGuard fuses **CoinGecko Onchain API** market/OHLCV analytics with live **Solana Mainnet RPC** on-chain authority & holder audits, **Jupiter V6** executable slippage curves, a **Concentrated Liquidity (CLMM) Impermanent Loss Planner**, and optional **Solana Devnet Memo** pre-trade guardrail receipts.

![TailGuard Live Terminal](docs/screenshots/01_tailguard_terminal_live.png)

---

## Key Capabilities

1. **Deterministic 5-Factor Pre-Trade Circuit Breaker (`0–100` Score -> `PASS / CAUTION / BLOCK`):**
   - Evaluates On-Chain Mint/Freeze/Token-2022 Authority safety (25 pts), Top-10 Holder Concentration (15 pts), CoinGecko Pool Reserve Depth vs Order Clip (20 pts), CoinGecko OHLCV 95% Daily VaR & Volatility (20 pts), and Executable Slippage vs User Ceiling (20 pts).
   - Computes an actionable **Safe Max Clip (USD)** for your chosen slippage ceiling.
2. **Interactive Concentrated Liquidity (CLMM) LP Range & Impermanent Loss Planner:**
   - Exact Raydium CLMM / Orca Whirlpool / Uniswap V3 math: computes **Capital Efficiency Multiplier**, **Estimated Fee APR**, **Log-Normal Out-of-Range Probability** via `erf()` CDF, **±1σ / ±2σ Volatility-Scaled Range Recommendations**, and interactive **Net P&L (Fees − IL) vs Pure IL** payoff curves (`-50%` to `+100%` shocks).
3. **Executable Slippage Curve & Multi-Pool Fragmentation:**
   - Compares executable price impact across `$250`, `$1,000`, `$5,000`, and `$25,000` clips alongside alternative Raydium / Orca / Meteora pools for the same mint.
4. **Zero-Lookahead Historical Stress Backtester:**
   - Replays real CoinGecko hourly OHLCV candles to compare unguarded buy-and-hold equity against TailGuard's rolling 6-hour volatility/drawdown circuit breaker.
5. **On-Chain Solana Devnet Guardrail Receipt:**
   - Optional Phantom/Solflare wallet connection lets traders sign a zero-risk **Solana Devnet Memo** transaction (`MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr`) recording their pre-trade risk score and verdict with a verifiable Solscan Devnet link.
6. **Agentic-Era Native WebMCP Support (`document.modelContext` + Declarative HTML + `/.well-known/webmcp.json`):**
   - Exposes 5 structured client-side tools (`search_solana_pools`, `audit_solana_pool`, `simulate_clmm_lp`, `switch_terminal_tab`, `get_active_analysis`) via [`src/lib/webmcp.ts`](src/lib/webmcp.ts) and declarative `toolname` / `tooldescription` form attributes so AI browser agents can invoke TailGuard natively without DOM scraping.

---

## How CoinGecko API Is Used

TailGuard's server-side client ([`src/lib/coingecko.ts`](src/lib/coingecko.ts)) keeps API keys strictly on the server (never exposed to the client bundle) and supports **CoinGecko Analyst / Pro API (`pro-api.coingecko.com/api/v3/onchain/...`)**, **CoinGecko Demo API**, and an automatic **public CoinGecko Onchain (GeckoTerminal) fallback** so judges can run the app immediately even without configuring a key:

- **`GET /networks/solana/trending_pools`** — Populates the live Solana long-tail pool screener with TVL, 24h volume, 24h price change, and buy/sell counts.
- **`GET /search/pools?query=...&network=solana`** & **`GET /networks/solana/tokens/{mint}/pools`** — Supports searching by token symbol, pool name, or Solana SPL mint address and reveals multi-pool liquidity fragmentation across DEXs.
- **`GET /networks/solana/tokens/{mint}/info`** — Enriches on-chain audits with total holder count (`825K+` on JUP), Top-10 holder concentration %, and security flags so high-holder DAO tokens never degrade to `N/A` when public Solana RPCs throttle `getTokenLargestAccounts`.
- **`GET /networks/solana/pools/{pool}/ohlcv/hour?aggregate=1&limit=120`** — Streams up to 5 days of hourly OHLCV candles powering realized log-return volatility (`σ_ann`), 95%/99% historical VaR, Expected Shortfall (CVaR), causal Wilder ATR(14), CLMM out-of-range probabilities, and the zero-lookahead stress backtest.

---

## How Solana Is Used

- **Live Solana Mainnet RPC Audits ([`src/lib/solana.ts`](src/lib/solana.ts)):**
  - `getAccountInfo` (`jsonParsed`) inspects SPL Token vs **Token-2022** ownership, active `mintAuthority`, active `freezeAuthority`, and dangerous Token-2022 extensions (`permanentDelegate`, `transferFeeConfig`, `transferHook`, `nonTransferable`).
  - `getTokenLargestAccounts` calculates live **Top-10 Holder Concentration (%)** directly from Solana on-chain state.
- **Executable Solana Routing (`Jupiter V6`):**
  - Queries live USDC → Target Mint quotes across 4 order sizes to measure real on-chain price impact (with a transparent constant-product reserve model fallback if public quote endpoints rate-limit).
- **Solana Wallet & Devnet Memo Transactions ([`src/components/WalletGuardrailCommit.tsx`](src/components/WalletGuardrailCommit.tsx)):**
  - Connects Phantom/Solflare via `@solana/web3.js` and submits verifiable **Solana Devnet Memo** pre-trade guardrail receipts.

---

## Quick Start (Run Locally in 60 Seconds)

### Prerequisites
- Node.js `>= 20` and npm `>= 10`

### 1. Install Dependencies
```bash
npm install
```

### 2. Configure Environment (Optional — Works Out of the Box!)
```bash
cp .env.example .env.local
```
- Add your CoinGecko Analyst/Pro API key to `COINGECKO_API_KEY` in `.env.local` (never commit `.env.local`).
- Leaving `COINGECKO_API_KEY` blank automatically activates the public CoinGecko Onchain fallback so judges can test immediately.

### 3. Run Quantitative Unit Tests & Typecheck
```bash
npm test
npm run typecheck
```

### 4. Start the App
```bash
npm run dev
# Open http://localhost:3000
```

---

## Attribution & Disclaimer

- Market, pool liquidity, and OHLCV data provided by **[CoinGecko API](https://www.coingecko.com/en/api)**.
- TailGuard is an analytical and paper-execution risk guardrail tool. It does not provide financial advice or guarantee trading profits.
