import type { Metadata } from "next";
import { JetBrains_Mono, Plus_Jakarta_Sans, Space_Grotesk } from "next/font/google";
import "./globals.css";
import { Providers } from "@/components/Providers";

const sans = Plus_Jakarta_Sans({
  subsets: ["latin"],
  variable: "--font-sans",
  weight: ["400", "500", "600", "700"],
});

const display = Space_Grotesk({
  subsets: ["latin"],
  variable: "--font-display",
  weight: ["500", "600", "700"],
});

const mono = JetBrains_Mono({
  subsets: ["latin"],
  variable: "--font-mono",
  weight: ["400", "500", "600"],
});

export const metadata: Metadata = {
  title: "SkillGuard — On-Chain Security Sandbox for AI Agents",
  description:
    "Cryptographic execution firewall for AI agents using Particle CS Bloxchain, ENSv2 + ERC-8004, and Uniswap v4 Hooks on Ethereum Sepolia.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`dark ${sans.variable} ${display.variable} ${mono.variable}`}>
      <body className="min-h-screen bg-[#090B10] font-sans text-[#E8ECF2] antialiased selection:bg-emerald-500/25 selection:text-emerald-200">
        <Providers>{children}</Providers>
      </body>
    </html>
  );
}
