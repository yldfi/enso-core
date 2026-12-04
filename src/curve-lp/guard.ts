import { stableswapExact, type StableLiquidityParams } from "@yldfi/curve-amm-math";

/** 1e18 fixed point, the unit of Curve's `stored_rates()` and of the guard's reference bid. */
export const CURVE_LP_SCALE = 10n ** 18n;

const BPS = 10_000n;

export type CurveLiquidityParams = StableLiquidityParams;

/**
 * Default limits for the LP entry/exit guards. They are judgement calls, not
 * measurements: they bound how far a zap may push a pool away from its market
 * price, and how much the guard may cost the depositor.
 */
export interface LpGuardLimits {
  /** Refuse a single-sided deposit that widens the pool's bid gap by more than this. */
  maxDirectOvershootBps: bigint;
  /** Allow the guard to choose a costlier route only within this LP sacrifice. */
  maxGuardSacrificeBps: bigint;
  /** Refuse a single-sided deposit that moves the pool's own bid by more than this. */
  maxUnpricedBidMoveBps: bigint;
  /** Fallback rule without live gas pricing: require the alternative to beat by this. */
  fallbackMinAdvantageBps: bigint;
}

export const DEFAULT_LP_GUARD_LIMITS: Readonly<LpGuardLimits> = {
  maxDirectOvershootBps: 200n,
  maxGuardSacrificeBps: 100n,
  maxUnpricedBidMoveBps: 200n,
  fallbackMinAdvantageBps: 10n,
};

/**
 * The pool's marginal bid for `dxUnit` of coin `i`, in the other coin's raw
 * units. `balances` overrides the state's balances (e.g. after a candidate
 * deposit or swap) so before/after comparisons use the same pool maths.
 */
export function curveBidForCoin(
  params: CurveLiquidityParams,
  i: 0 | 1,
  dxUnit: bigint,
  balances: readonly bigint[] = params.balances,
): bigint {
  if (dxUnit <= 0n) return 0n;
  return stableswapExact.getDyVariant(
    { ...params, balances: [...balances] },
    i,
    i === 0 ? 1 : 0,
    dxUnit,
  );
}

/**
 * How many bps a single-sided deposit of `amountIn` of coin `i` pushes the
 * pool's bid for coin `i` further below `referenceBid` (the market price of
 * `dxUnit` of coin `i` in the other coin, 1e18 scaled). A pool already below
 * the reference counts only the increase; a move up to the reference counts 0.
 * Returns 0 when the inputs cannot support a comparison.
 */
export function curveDepositOvershootIncreaseBps(
  params: CurveLiquidityParams,
  i: 0 | 1,
  amountIn: bigint,
  referenceBid: bigint,
  dxUnit: bigint = CURVE_LP_SCALE,
): bigint {
  if (amountIn <= 0n || referenceBid <= 0n || dxUnit <= 0n) return 0n;
  const shortfallBps = (bid: bigint) =>
    bid >= referenceBid ? 0n : ((referenceBid - bid) * BPS) / referenceBid;
  const before = shortfallBps(curveBidForCoin(params, i, dxUnit));
  const amounts: [bigint, bigint] = i === 0 ? [amountIn, 0n] : [0n, amountIn];
  const after = stableswapExact.calcAddLiquidityExact(params, amounts);
  const afterBps = shortfallBps(curveBidForCoin(params, i, dxUnit, after.balances));
  return afterBps > before ? afterBps - before : 0n;
}

/**
 * How many bps adding `amounts` ([coin0, coin1]) moves the pool's bid for coin
 * `i` away from `referenceBid`, in either direction. A deposit that moves the
 * bid toward the reference counts 0. Used where a split collapsed to a
 * single-sided deposit and there is no balanced alternative to switch to.
 */
export function curveDepositDeviationIncreaseBps(
  params: CurveLiquidityParams,
  amounts: readonly [bigint, bigint],
  i: 0 | 1,
  referenceBid: bigint,
  dxUnit: bigint = CURVE_LP_SCALE,
): bigint {
  if ((amounts[0] <= 0n && amounts[1] <= 0n) || referenceBid <= 0n || dxUnit <= 0n) return 0n;
  const deviationBps = (bid: bigint) => {
    const gap = bid >= referenceBid ? bid - referenceBid : referenceBid - bid;
    return (gap * BPS) / referenceBid;
  };
  const before = deviationBps(curveBidForCoin(params, i, dxUnit));
  const after = stableswapExact.calcAddLiquidityExact(params, [...amounts]);
  const afterBps = deviationBps(curveBidForCoin(params, i, dxUnit, after.balances));
  return afterBps > before ? afterBps - before : 0n;
}

/**
 * How far (bps) a single-sided deposit of `amountIn` of coin `i` lowers the
 * pool's own bid for that coin, with no external reference price. Used to
 * refuse a single-sided deposit when no balanced route can be quoted, so the
 * pool's own maths is the only evidence available.
 */
export function curveDepositBidMoveBps(
  params: CurveLiquidityParams,
  i: 0 | 1,
  amountIn: bigint,
  dxUnit: bigint = CURVE_LP_SCALE,
): bigint {
  if (amountIn <= 0n || dxUnit <= 0n) return 0n;
  const before = curveBidForCoin(params, i, dxUnit);
  if (before <= 0n) return 0n;
  const amounts: [bigint, bigint] = i === 0 ? [amountIn, 0n] : [0n, amountIn];
  const after = stableswapExact.calcAddLiquidityExact(params, amounts);
  const afterBid = curveBidForCoin(params, i, dxUnit, after.balances);
  return afterBid >= before ? 0n : ((before - afterBid) * BPS) / before;
}

/** Exact LP minted by `add_liquidity(amounts)` on this pool state. */
export function calcExpectedLpMint(
  params: CurveLiquidityParams,
  amounts: readonly [bigint, bigint],
): bigint {
  if (amounts[0] <= 0n && amounts[1] <= 0n) return 0n;
  return stableswapExact.calcAddLiquidityExact(params, [...amounts]).lpAmount;
}

/** Exact coin output of `remove_liquidity_one_coin(lpAmount, coinIndex)`. */
export function calcExpectedWithdrawOneCoin(
  params: CurveLiquidityParams,
  lpAmount: bigint,
  coinIndex: 0 | 1,
): bigint {
  if (lpAmount <= 0n) return 0n;
  const [dy] = stableswapExact.calcWithdrawOneCoinExact(params, lpAmount, coinIndex);
  return dy;
}

/** Index of the heavier coin in rate-adjusted pool units. */
export function heavierCoinIndex(params: CurveLiquidityParams): 0 | 1 {
  const xp0 = (params.balances[0] * params.rates[0]) / CURVE_LP_SCALE;
  const xp1 = (params.balances[1] * params.rates[1]) / CURVE_LP_SCALE;
  return xp0 > xp1 ? 0 : 1;
}

export interface BalancedCurveSplit {
  /** Input portion converted to and deposited as coin 0. */
  forCoin0: bigint;
  /** Input portion converted to and deposited as coin 1. */
  forCoin1: bigint;
}

/**
 * Split of `amountIn` that lands on the pool's current `bal0 : bal1` raw
 * ratio after converting `forCoin0` into coin 0 and `forCoin1` into coin 1 at
 * `coin1PerCoin0` (raw units of coin 1 per `dxUnit` of coin 0, 1e18 scaled).
 *
 * Derivation:
 *   R = bal0 / bal1
 *   forCoin0 / (forCoin1 * r) = R  =>  forCoin1 = amountIn / (1 + R * r)
 *
 * Sub-0.5% legs collapse to a single-sided split so the user does not pay a
 * swap's gas for dust. Callers apply their own guard to the result.
 */
export function computeBalancedCurveSplit(
  amountIn: bigint,
  balances: readonly [bigint, bigint],
  coin1PerCoin0: bigint,
  dxUnit: bigint = CURVE_LP_SCALE,
): BalancedCurveSplit {
  if (amountIn <= 0n) throw new Error("Input amount must be positive");
  const [bal0, bal1] = balances;
  if (bal0 <= 0n || bal1 <= 0n || coin1PerCoin0 <= 0n || dxUnit <= 0n) {
    throw new Error("Pool balances and exchange rate must be positive");
  }
  const ratioScaled = (bal0 * dxUnit) / bal1;
  const denominator = dxUnit + (ratioScaled * coin1PerCoin0) / dxUnit;
  const forCoin1 = (amountIn * dxUnit) / denominator;
  const forCoin0 = amountIn - forCoin1;

  if (forCoin0 * 200n < amountIn) return { forCoin0: 0n, forCoin1: amountIn };
  if (forCoin1 * 200n < amountIn) return { forCoin0: amountIn, forCoin1: 0n };
  return { forCoin0, forCoin1 };
}

export type BalancedZapInReason =
  | "no-balanced-option"
  | "price-guard"
  | "guard-too-costly"
  | "gas-unavailable"
  | "net-of-gas";

export interface BalancedZapInChoice {
  useBalanced: boolean;
  reason: BalancedZapInReason;
}

export interface BalancedZapInModeParams {
  /** Deposit size in input-token wei. */
  amountIn: bigint;
  /** LP the single-sided deposit mints. */
  directLp: bigint;
  /** LP the balanced deposit mints, or 0 when it cannot be quoted. */
  balancedLp: bigint;
  /** Extra gas units the balanced route costs over the direct one. */
  balancedExtraGas: bigint;
  /** Cost of one gas unit in input-token wei, or null when gas pricing is unavailable. */
  unitGasCostInInput: bigint | null;
  /** bps the single-sided deposit widens the pool's bid gap, or null when no reference exists. */
  directOvershootIncreaseBps: bigint | null;
  limits?: Partial<LpGuardLimits>;
}

/**
 * Chooses between a single-sided deposit and a balanced one.
 *
 * The balanced route mints more LP at large sizes but costs more gas. With
 * live gas pricing both are compared in LP net of that gas. The single-sided
 * route is refused when it would push the pool's bid for the deposited coin
 * more than `maxDirectOvershootBps` further from the market price, because the
 * pool is then open to a backrun and to sandwiching. The guard itself is
 * bounded: it is only chosen while the balanced route stays within
 * `maxGuardSacrificeBps` of the direct one, counting gas when known. Without
 * gas pricing the fixed `fallbackMinAdvantageBps` rule applies.
 */
export function selectBalancedZapInMode(params: BalancedZapInModeParams): BalancedZapInChoice {
  const limits = { ...DEFAULT_LP_GUARD_LIMITS, ...params.limits };
  const { amountIn, directLp, balancedLp, balancedExtraGas, unitGasCostInInput } = params;
  if (balancedLp <= 0n || amountIn <= 0n) {
    return { useBalanced: false, reason: "no-balanced-option" };
  }
  const gasKnown = unitGasCostInInput !== null && unitGasCostInInput > 0n;
  const extraGasLp = gasKnown
    ? (balancedExtraGas * unitGasCostInInput * directLp) / amountIn
    : 0n;
  if (
    params.directOvershootIncreaseBps !== null &&
    params.directOvershootIncreaseBps > limits.maxDirectOvershootBps
  ) {
    const floor = (directLp * (BPS - limits.maxGuardSacrificeBps)) / BPS;
    return balancedLp - extraGasLp >= floor
      ? { useBalanced: true, reason: "price-guard" }
      : { useBalanced: false, reason: "guard-too-costly" };
  }
  if (!gasKnown) {
    return {
      useBalanced: balancedLp * BPS > directLp * (BPS + limits.fallbackMinAdvantageBps),
      reason: "gas-unavailable",
    };
  }
  return { useBalanced: balancedLp > directLp + extraGasLp, reason: "net-of-gas" };
}

export interface ExitOptionQuote {
  /** Expected output of this option, in the exit token's raw units. */
  out: bigint;
  /** Gas units this option costs. */
  gasUnits: bigint;
}

/**
 * Chooses between two exit venues by output net of their gas, when the cost of
 * a gas unit in the exit token is known; by gross output otherwise. An option
 * with no quote is never chosen, and ties go to `second` (the incumbent redeem
 * path), so a marginal quote never moves the user onto a different venue.
 */
export function selectBetterExitVenue(params: {
  first: ExitOptionQuote;
  second: ExitOptionQuote;
  unitGasCost: bigint | null;
}): "first" | "second" | null {
  const { first, second, unitGasCost } = params;
  if (first.out <= 0n && second.out <= 0n) return null;
  if (first.out <= 0n) return "second";
  if (second.out <= 0n) return "first";
  if (unitGasCost === null || unitGasCost <= 0n) {
    return first.out > second.out ? "first" : "second";
  }
  const firstNet = first.out - first.gasUnits * unitGasCost;
  const secondNet = second.out - second.gasUnits * unitGasCost;
  return firstNet > secondNet ? "first" : "second";
}
