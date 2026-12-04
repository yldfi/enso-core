export type { BalancedSplit, CurveTwoCoinState } from "./math";
export { computeBalancedSplit, computeCurveLpNavUsd } from "./math";

export type {
  BalancedCurveSplit,
  BalancedZapInChoice,
  BalancedZapInModeParams,
  BalancedZapInReason,
  CurveLiquidityParams,
  ExitOptionQuote,
  LpGuardLimits,
} from "./guard";
export {
  CURVE_LP_SCALE,
  DEFAULT_LP_GUARD_LIMITS,
  calcExpectedLpMint,
  calcExpectedWithdrawOneCoin,
  computeBalancedCurveSplit,
  curveBidForCoin,
  curveDepositBidMoveBps,
  curveDepositDeviationIncreaseBps,
  curveDepositOvershootIncreaseBps,
  heavierCoinIndex,
  selectBalancedZapInMode,
  selectBetterExitVenue,
} from "./guard";

export type {
  CurveLpWrapperKind,
  VerifiedCurveLpTarget,
} from "./registry";
export { verifyCanonicalCurveLpTarget } from "./registry";
