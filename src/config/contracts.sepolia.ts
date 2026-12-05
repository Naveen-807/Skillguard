import type { Address } from "viem";

export const SEPOLIA_CHAIN_ID = 11155111 as const;
export const SEPOLIA_EXPLORER = "https://sepolia.etherscan.io";

/**
 * Official protocol deployments on Ethereum Sepolia (Chain ID 11155111).
 */
export const SEPOLIA_PROTOCOL_ADDRESSES = {
  // Canonical Deterministic CREATE2 Proxy
  CREATE2_DEPLOYER: "0x4e59b44847b379578588920cA78FbF26c0B4956C" as Address,

  // Particle CS Bloxchain Protocol (createx-v1.1.0 official catalog)
  BLOXCHAIN: {
    BasicFactory: "0xd0b7fb73518a6f02a06213c909ecb9f410c48da8" as Address,
    BasicAccountImpl: "0xcd82b509a099b69e612ebc8c20bbe9f900b17402" as Address,
    EngineBlox: "0x3500b5a7b73d691b32cec7bb7346dc16e78808a3" as Address,
    SecureOwnableDefinitions: "0x45daf8a1ad56f9d6095df38e562dddcdbc2652e7" as Address,
    RuntimeRBACDefinitions: "0xebf95ea80e5a5576f49b1458babbe5694e01c895" as Address,
    GuardControllerDefinitions: "0xc3978841885f8c6f7b408b7264c63842d66d0b2c" as Address,
  },

  // Uniswap v4 & Universal Router (developers.uniswap.org/deployments.json)
  UNISWAP: {
    PoolManager: "0xE03A1074c86CFeDd5C142C4F04F1a1536e203543" as Address,
    PositionManager: "0x429ba70129df741B2Ca2a85BC3A2a3328e5c09b4" as Address,
    V4Quoter: "0x68aFa8b853cAa7a2D40B0F6AEE5C4DbC147C8244" as Address,
    StateView: "0xE1Dd9c3fA50EDB962E442f60DfBc432e24537E4C" as Address,
    PoolSwapTest: "0x9B6b46e2c869aa39918Db7f52f5557FE577B6eEe" as Address,
    PoolModifyLiquidityTest: "0x0C478023803a644c94c4CE1C1e7b9A087e411B0A" as Address,
    UniversalRouter: "0x7E4f6c5e954Da5c61B3423D81E2277431Ac043f3" as Address,
    Permit2: "0x000000000022D473030F116dDEE9F6B43aC78BA3" as Address,
  },

  // ENSv2 & ERC-8004 (docs.ens.domains/learn/deployments#sepolia-ensv2)
  ENS: {
    ETHRegistrar: "0xf633e7fc17e2bbe0d0965d18ec1821dcb754a3d3" as Address,
    ETHRegistry: "0xd4ebcbbdf463c9c45784603db0ddd499bc44a8b4" as Address,
    VerifiableFactory: "0xda70306c98e97ece36f997a21368e53298572991" as Address,
    PermissionedResolverImpl: "0x115eb53f0c60696633855f90b138178fb40b2b2c" as Address,
    UserRegistryImpl: "0x0822d199699f0a9d378617817a1439663234a126" as Address,
    UniversalResolverV2: "0x24e1d8e068620b647ca097f961a61055f4f42d72" as Address,
    UpgradableUniversalResolverProxy: "0xeEeEEEeE14D718C2B47D9923Deab1335E144EeEe" as Address,
    StandardRentPriceOracle: "0x8196665d4ca7488b6474a9ec8e7d2719fb42263a" as Address,
    ERC8004IdentityRegistry: "0x8004A818BFB912233c491871b3d84c89A494BD9e" as Address,
  },
} as const;
