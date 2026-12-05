import type { Metadata } from "next";
import "./globals.css";
import { Providers } from "@/components/Providers";

export const metadata: Metadata = {
  title: "SkillGuard — On-Chain Sandbox for Poisoned AI Agent Skills",
  description:
    "Runtime least-privilege sandbox powered by Particle CS Bloxchain Protocol, ENSv2 + ERC-8004, and Uniswap v4 Hooks on Ethereum Sepolia.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className="dark">
      <body className="min-h-screen antialiased selection:bg-emerald-500/30 selection:text-emerald-200">
        <Providers>{children}</Providers>
      </body>
    </html>
  );
}
