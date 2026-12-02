import { getAddress, type Address } from "viem";

/**
 * Canonical Enso V1/V2 contract addresses on Ethereum Mainnet (Chain ID 1).
 * Source: https://docs.enso.build/pages/build/reference/deployments
 */
export const ENSO_ROUTER_V1_ADDRESS: Address = getAddress(
  "0x80EbA3855878739F4710233A8a19d89Bdd2ffB8E",
);

export const ENSO_ROUTER_V2_ADDRESS: Address = getAddress(
  "0xF75584eF6673aD213a685a1B58Cc0330B8eA22Cf",
);

export const ENSO_DELEGATE_V2_ADDRESS: Address = getAddress(
  "0xA2F4f9C6ec598CA8c633024f8851c79CA5F43e48",
);

/**
 * Shared EnsoShortcuts executor. Callable by anyone via EnsoRouter: MUST NEVER
 * receive ERC-20 approvals or be called directly as a user/signer target.
 */
export const ENSO_SHORTCUTS_ADDRESS: Address = getAddress(
  "0x4Fe93ebC4Ce6Ae4f81601cC7Ce7139023919E003",
);

export const ENSO_NATIVE_TOKEN_ADDRESS: Address = getAddress(
  "0xEeeeeEeeeEeEeeEeEeEeeEEEeeeeEeeeeeeeEEeE",
);

/**
 * ERC-20 tokens on Ethereum mainnet that revert on `approve(spender, nonZero)`
 * when existing `allowance > 0` (must reset allowance to `0` first).
 */
export const ZERO_FIRST_APPROVAL_TOKENS: ReadonlySet<string> = new Set([
  "0xdac17f958d2ee523a2206206994597c13d831ec7", // USDT
  "0xd533a949740bb3306d119cc777fa900ba034cd52", // CRV
]);

/** Canonical Ethereum mainnet protocol & registry addresses. */
export const MAINNET_MULTICALL3_ADDRESS: Address = getAddress(
  "0xcA11bde05977b3631167028862bE2a173976CA11",
);

export const CURVE_META_REGISTRY_ADDRESS: Address = getAddress(
  "0xF98B45FA17DE75FB1aD0e7aFD971b0ca00e379fC",
);

export const STAKEDAO_CURVE_PROTOCOL_CONTROLLER_ADDRESS: Address = getAddress(
  "0x2d8BcE1FaE00a959354aCD9eBf9174337A64d4fb",
);

export const CONVEX_BOOSTER_ADDRESS: Address = getAddress(
  "0xF403C135812408BFbE8713b5A23a04b3D48AAE31",
);

export const YEARN_V2_CURVE_FACTORY_ADDRESS: Address = getAddress(
  "0x21b1FC8A52f179757bf555346130bF27c0C2A17A",
);

export const YEARN_V2_REGISTRY_ADDRESS: Address = getAddress(
  "0xaF1f5e1c19cB68B30aAD73846eFfDf78a5863319",
);

export const CVX_ADDRESS: Address = getAddress(
  "0x4e3FBD56CD56c3e72c1403e103b45Db9da5B9D2B",
);

export const PX_CVX_ADDRESS: Address = getAddress(
  "0xBCe0Cf87F513102F22232436CCa2ca49e815C3aC",
);

export const LPX_CVX_ADDRESS: Address = getAddress(
  "0x389fB29230D02e67eB963C1F5A00f2b16f95BEb7",
);
