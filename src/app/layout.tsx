import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "TailGuard — Solana Long-Tail Pre-Trade Risk & CLMM LP Terminal",
  description:
    "Pre-trade circuit breaker, Solana RPC mint/whale audit, Jupiter slippage curve, and concentrated liquidity IL planner powered by CoinGecko API.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className="dark">
      <head>
        <meta name="color-scheme" content="dark" />
      </head>
      <body className="min-h-screen bg-[#070A12] text-[#F3F5FA] antialiased selection:bg-[#14F195]/25 selection:text-[#14F195]">
        {children}
      </body>
    </html>
  );
}
