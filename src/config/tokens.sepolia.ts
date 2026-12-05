import type { Address } from "viem";

/**
 * Canonical Ethereum Sepolia (Chain ID 11155111) testnet tokens.
 * Zero custom/mock tokens are deployed.
 */
export const SEPOLIA_TOKENS = {
  ETH: {
    symbol: "ETH",
    name: "Ether",
    address: "0x0000000000000000000000000000000000000000" as Address,
    decimals: 18,
  },
  USDC: {
    symbol: "USDC",
    name: "USD Coin (Circle Sepolia)",
    address: "0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238" as Address,
    decimals: 6,
  },
  WETH: {
    symbol: "WETH",
    name: "Wrapped Ether (Sepolia)",
    address: "0xfFf9976782d46CC05630D1f6eBAb18b2324d6B14" as Address,
    decimals: 18,
  },
  UNI: {
    symbol: "UNI",
    name: "Uniswap (Sepolia)",
    address: "0x1f9840a85d5aF5bf1D1762F925BDADdC4201F984" as Address,
    decimals: 18,
  },
} as const;
