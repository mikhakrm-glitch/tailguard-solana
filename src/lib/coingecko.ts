import type { OhlcvCandle, PoolCandidate } from "./types";

interface CacheEntry<T> {
  expiresAt: number;
  value: T;
}

const TTL_MS = 45_000;
const cache = new Map<string, CacheEntry<unknown>>();

function getCached<T>(key: string): T | null {
  const hit = cache.get(key);
  if (!hit) return null;
  if (Date.now() > hit.expiresAt) {
    cache.delete(key);
    return null;
  }
  return hit.value as T;
}

function setCached<T>(key: string, value: T, ttlMs = TTL_MS): T {
  cache.set(key, { value, expiresAt: Date.now() + ttlMs });
  return value;
}

export function getCoinGeckoConfig(): {
  baseUrl: string;
  headers: Record<string, string>;
  mode: "coingecko-pro" | "coingecko-demo" | "geckoterminal-public";
} {
  const apiKey = (process.env.COINGECKO_API_KEY || "").trim();
  const tier = (process.env.COINGECKO_API_TIER || "pro").trim().toLowerCase();

  if (apiKey && tier === "pro") {
    return {
      baseUrl: "https://pro-api.coingecko.com/api/v3/onchain",
      headers: {
        Accept: "application/json",
        "x-cg-pro-api-key": apiKey,
        "User-Agent": "TailGuard-Solana-Hackathon/1.0",
      },
      mode: "coingecko-pro",
    };
  }
  if (apiKey && tier === "demo") {
    return {
      baseUrl: "https://api.coingecko.com/api/v3/onchain",
      headers: {
        Accept: "application/json",
        "x-cg-demo-api-key": apiKey,
        "User-Agent": "TailGuard-Solana-Hackathon/1.0",
      },
      mode: "coingecko-demo",
    };
  }
  return {
    baseUrl: "https://api.geckoterminal.com/api/v2",
    headers: {
      Accept: "application/json",
      "User-Agent": "TailGuard-Solana-Hackathon/1.0",
    },
    mode: "geckoterminal-public",
  };
}

async function fetchCgJson<T>(path: string): Promise<{ data: T; mode: "coingecko-pro" | "coingecko-demo" | "geckoterminal-public" }> {
  const cfg = getCoinGeckoConfig();
  const cacheKey = `${cfg.mode}:${path}`;
  const cached = getCached<{ data: T; mode: typeof cfg.mode }>(cacheKey);
  if (cached) return cached;

  const url = `${cfg.baseUrl}${path}`;
  const res = await fetch(url, { headers: cfg.headers, next: { revalidate: 30 } });

  // Automatic fallback to public CoinGecko Onchain (GeckoTerminal) if Pro/Demo key hits limit or invalid
  if (!res.ok && cfg.mode !== "geckoterminal-public") {
    const fbRes = await fetch(`https://api.geckoterminal.com/api/v2${path}`, {
      headers: { Accept: "application/json", "User-Agent": "TailGuard-Solana-Hackathon/1.0" },
    });
    if (!fbRes.ok) {
      throw new Error(`CoinGecko Onchain API error (${fbRes.status}) on ${path}`);
    }
    const json = (await fbRes.json()) as T;
    return setCached(cacheKey, { data: json, mode: "geckoterminal-public" });
  }

  if (!res.ok) {
    throw new Error(`CoinGecko Onchain API error (${res.status}) on ${path}`);
  }

  const json = (await res.json()) as T;
  return setCached(cacheKey, { data: json, mode: cfg.mode });
}

interface RawPoolItem {
  id: string;
  attributes: {
    address: string;
    name: string;
    base_token_price_usd?: string | null;
    reserve_in_usd?: string | null;
    volume_usd?: { h24?: string | null };
    price_change_percentage?: { h24?: string | null };
    fdv_usd?: string | null;
    pool_created_at?: string | null;
    transactions?: {
      h24?: { buys?: number; sells?: number };
    };
  };
  relationships?: {
    base_token?: { data?: { id?: string } };
    quote_token?: { data?: { id?: string } };
    dex?: { data?: { id?: string } };
  };
}

function parsePoolItem(item: RawPoolItem): PoolCandidate {
  const a = item.attributes;
  const nameParts = (a.name || "TOKEN / SOL").split("/").map((s) => s.trim());
  const baseId = item.relationships?.base_token?.data?.id || "";
  const quoteId = item.relationships?.quote_token?.data?.id || "";
  const baseAddr = baseId.includes("_") ? baseId.split("_").slice(1).join("_") : baseId;
  const quoteAddr = quoteId.includes("_") ? quoteId.split("_").slice(1).join("_") : quoteId;
  const dexRaw = item.relationships?.dex?.data?.id || "solana-dex";

  return {
    id: item.id,
    poolAddress: a.address,
    name: a.name,
    dex: dexRaw.replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase()),
    baseTokenAddress: baseAddr,
    baseSymbol: nameParts[0] || "TOKEN",
    quoteTokenAddress: quoteAddr,
    quoteSymbol: nameParts[1] || "SOL",
    priceUsd: parseFloat(a.base_token_price_usd || "0") || 0,
    reserveUsd: parseFloat(a.reserve_in_usd || "0") || 0,
    volume24hUsd: parseFloat(a.volume_usd?.h24 || "0") || 0,
    priceChange24hPct: parseFloat(a.price_change_percentage?.h24 || "0") || 0,
    fdvUsd: a.fdv_usd ? parseFloat(a.fdv_usd) || null : null,
    buys24h: a.transactions?.h24?.buys ?? 0,
    sells24h: a.transactions?.h24?.sells ?? 0,
    poolCreatedAt: a.pool_created_at ?? null,
  };
}

export async function fetchSolanaTrendingPools(): Promise<{
  pools: PoolCandidate[];
  mode: "coingecko-pro" | "coingecko-demo" | "geckoterminal-public";
}> {
  const { data, mode } = await fetchCgJson<{ data: RawPoolItem[] }>("/networks/solana/trending_pools?page=1");
  const pools = (data.data || [])
    .map(parsePoolItem)
    .filter((p) => p.priceUsd > 0 && p.reserveUsd > 100);
  return { pools, mode };
}

export async function searchSolanaPools(query: string): Promise<{
  pools: PoolCandidate[];
  mode: "coingecko-pro" | "coingecko-demo" | "geckoterminal-public";
}> {
  const q = query.trim();
  if (!q) return fetchSolanaTrendingPools();

  // If looks like a Solana Base58 mint address (32-44 chars, no spaces), query token pools directly
  if (/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(q)) {
    try {
      const byMint = await fetchPoolsByTokenMint(q);
      if (byMint.pools.length > 0) return byMint;
    } catch {
      // fall through to pool search
    }
  }

  const encoded = encodeURIComponent(q);
  const { data, mode } = await fetchCgJson<{ data: RawPoolItem[] }>(
    `/search/pools?query=${encoded}&network=solana&page=1`
  );
  const pools = (data.data || [])
    .map(parsePoolItem)
    .filter((p) => p.priceUsd > 0);
  return { pools, mode };
}

export async function fetchPoolsByTokenMint(mintAddress: string): Promise<{
  pools: PoolCandidate[];
  mode: "coingecko-pro" | "coingecko-demo" | "geckoterminal-public";
}> {
  const { data, mode } = await fetchCgJson<{ data: RawPoolItem[] }>(
    `/networks/solana/tokens/${encodeURIComponent(mintAddress)}/pools?page=1`
  );
  const pools = (data.data || [])
    .map(parsePoolItem)
    .filter((p) => p.priceUsd > 0)
    .sort((a, b) => b.reserveUsd - a.reserveUsd);
  return { pools, mode };
}

export async function fetchSingleSolanaPool(poolAddress: string): Promise<{
  pool: PoolCandidate;
  mode: "coingecko-pro" | "coingecko-demo" | "geckoterminal-public";
}> {
  const { data, mode } = await fetchCgJson<{ data: RawPoolItem }>(
    `/networks/solana/pools/${encodeURIComponent(poolAddress)}`
  );
  return { pool: parsePoolItem(data.data), mode };
}

export async function fetchPoolOhlcvHours(
  poolAddress: string,
  limit = 120
): Promise<{
  candles: OhlcvCandle[];
  mode: "coingecko-pro" | "coingecko-demo" | "geckoterminal-public";
}> {
  const { data, mode } = await fetchCgJson<{
    data: { attributes: { ohlcv_list: [number, number, number, number, number, number][] } };
  }>(`/networks/solana/pools/${encodeURIComponent(poolAddress)}/ohlcv/hour?aggregate=1&limit=${limit}`);

  const list = data?.data?.attributes?.ohlcv_list || [];
  const candles: OhlcvCandle[] = list
    .map(([timestamp, open, high, low, close, volume]) => ({
      timestamp,
      open,
      high,
      low,
      close,
      volume,
    }))
    .sort((a, b) => a.timestamp - b.timestamp);

  return { candles, mode };
}

export interface CoinGeckoTokenOnchainInfo {
  holdersCount: number | null;
  top10HolderPct: number | null;
  gtScore: number | null;
  mintAuthorityActive: boolean | null;
  freezeAuthorityActive: boolean | null;
  decimals: number | null;
}

/**
 * Fetches rich on-chain token holder distribution & security metadata from
 * CoinGecko Onchain `/networks/solana/tokens/{mint}/info` (solves public RPC
 * `getTokenLargestAccounts` limits on >100k-holder tokens such as JUP/BONK/WIF).
 */
export async function fetchTokenOnchainInfo(
  mintAddress: string
): Promise<CoinGeckoTokenOnchainInfo | null> {
  if (!mintAddress) return null;
  try {
    const { data } = await fetchCgJson<{
      data?: {
        attributes?: {
          decimals?: number | null;
          gt_score?: number | null;
          mint_authority?: string | null;
          freeze_authority?: string | null;
          holders?: {
            count?: number | null;
            distribution_percentage?: {
              top_10?: string | number | null;
            };
          };
        };
      };
    }>(`/networks/solana/tokens/${encodeURIComponent(mintAddress)}/info`);

    const attr = data?.data?.attributes;
    if (!attr) return null;

    const top10Raw = attr.holders?.distribution_percentage?.top_10;
    const top10Parsed =
      top10Raw !== undefined && top10Raw !== null ? parseFloat(String(top10Raw)) : NaN;

    return {
      holdersCount:
        typeof attr.holders?.count === "number" && Number.isFinite(attr.holders.count)
          ? attr.holders.count
          : null,
      top10HolderPct: Number.isFinite(top10Parsed)
        ? Math.min(100, Math.max(0, Math.round(top10Parsed * 100) / 100))
        : null,
      gtScore:
        typeof attr.gt_score === "number" && Number.isFinite(attr.gt_score)
          ? Math.round(attr.gt_score * 10) / 10
          : null,
      mintAuthorityActive:
        attr.mint_authority === "yes" ? true : attr.mint_authority === "no" ? false : null,
      freezeAuthorityActive:
        attr.freeze_authority === "yes" ? true : attr.freeze_authority === "no" ? false : null,
      decimals: typeof attr.decimals === "number" ? attr.decimals : null,
    };
  } catch {
    return null;
  }
}
