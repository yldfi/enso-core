export interface CurveTwoCoinState {
  /** Raw pool balances [bal0, bal1]. */
  balances: readonly [bigint, bigint];
  /** Stored rates [rate0, rate1] scaled to 1e18 (for StableSwap-NG) or decimal-normalized [10^(36-dec0), 10^(36-dec1)]. */
  storedRates: readonly [bigint, bigint];
  /** Total LP supply (18 decimals). */
  totalSupply: bigint;
}

export interface BalancedSplit {
  /** Input amount allocated to coin 0 (wei). */
  amountForCoin0: bigint;
  /** Input amount allocated to coin 1 (wei). */
  amountForCoin1: bigint;
  /** Value weight of coin 0 in basis points (0..10_000). */
  coin0WeightBps: number;
  /** Index of the heavier coin in the pool (0 or 1). */
  heavyCoinIndex: 0 | 1;
}

const SCALE = 10n ** 18n;

/**
 * Computes the value-weighted 2-coin split of `totalAmountIn` that lands on
 * the Curve pool's current reserve ratio (`bal0 * rate0 : bal1 * rate1`),
 * supporting mixed decimals (e.g. 6-dec USDC + 18-dec crvUSD).
 */
export function computeBalancedSplit(
  totalAmountIn: bigint,
  pool: Pick<CurveTwoCoinState, "balances" | "storedRates">,
): BalancedSplit {
  if (totalAmountIn <= 0n) {
    throw new Error("totalAmountIn must be positive");
  }
  const value0 = (pool.balances[0] * pool.storedRates[0]) / SCALE;
  const value1 = (pool.balances[1] * pool.storedRates[1]) / SCALE;
  const totalValue = value0 + value1;
  if (totalValue <= 0n) {
    throw new Error("Curve pool has zero total reserve value");
  }

  const amountForCoin0 = (totalAmountIn * value0) / totalValue;
  const amountForCoin1 = totalAmountIn - amountForCoin0;
  const coin0WeightBps = Number((value0 * 10_000n) / totalValue);
  const heavyCoinIndex: 0 | 1 = value1 >= value0 ? 1 : 0;

  return {
    amountForCoin0,
    amountForCoin1,
    coin0WeightBps,
    heavyCoinIndex,
  };
}

/**
 * Computes Curve 2-coin LP NAV in USD from raw pool balances, decimals, coin
 * USD prices, and total LP supply.
 */
export function computeCurveLpNavUsd(params: {
  balances: readonly [bigint, bigint];
  decimals: readonly [number, number];
  pricesUsd: readonly [number, number];
  totalSupply: bigint;
}): number | null {
  if (params.totalSupply <= 0n) return null;
  const [p0, p1] = params.pricesUsd;
  if (!Number.isFinite(p0) || !Number.isFinite(p1) || p0 <= 0 || p1 <= 0) {
    return null;
  }
  const v0 = (Number(params.balances[0]) / 10 ** params.decimals[0]) * p0;
  const v1 = (Number(params.balances[1]) / 10 ** params.decimals[1]) * p1;
  const supply = Number(params.totalSupply) / 1e18;
  if (!Number.isFinite(supply) || supply <= 0) return null;
  return (v0 + v1) / supply;
}
