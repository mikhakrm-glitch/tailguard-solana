import { NextResponse } from "next/server";
import { fetchSolanaTrendingPools, searchSolanaPools } from "@/lib/coingecko";

export async function GET(request: Request) {
  try {
    const { searchParams } = new URL(request.url);
    const q = (searchParams.get("q") || "").trim();
    const result = q ? await searchSolanaPools(q) : await fetchSolanaTrendingPools();
    return NextResponse.json({
      pools: result.pools.slice(0, 14),
      dataSourceMode: result.mode,
      fetchedAt: new Date().toISOString(),
    });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to load Solana pools from CoinGecko API" },
      { status: 502 }
    );
  }
}
