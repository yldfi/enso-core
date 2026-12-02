import { describe, expect, it } from "vitest";
import { computeBalancedSplit, computeCurveLpNavUsd } from "./math";

const E18 = 10n ** 18n;
const E6 = 10n ** 6n;

describe("curve-lp math", () => {
  it("computes value-weighted split for equal 18-dec coins", () => {
    const split = computeBalancedSplit(1_000n * E18, {
      balances: [300n * E18, 700n * E18],
      storedRates: [E18, E18],
    });
    expect(split.amountForCoin0).toBe(300n * E18);
    expect(split.amountForCoin1).toBe(700n * E18);
    expect(split.amountForCoin0 + split.amountForCoin1).toBe(1_000n * E18);
    expect(split.coin0WeightBps).toBe(3000);
    expect(split.heavyCoinIndex).toBe(1);
  });

  it("handles mixed 6-dec USDC + 18-dec crvUSD via storedRates", () => {
    // 1_000_000 USDC (6 dec, rate 10^30) vs 3_000_000 crvUSD (18 dec, rate 10^18) => 25% / 75%
    const split = computeBalancedSplit(10_000n * E6, {
      balances: [1_000_000n * E6, 3_000_000n * E18],
      storedRates: [10n ** 30n, E18],
    });
    expect(split.amountForCoin0).toBe(2_500n * E6);
    expect(split.amountForCoin1).toBe(7_500n * E6);
    expect(split.coin0WeightBps).toBe(2500);
    expect(split.heavyCoinIndex).toBe(1);
  });

  it("accounts for appreciated ERC-4626 storedRates", () => {
    // coin0: 100 tokens @ 1.0, coin1: 100 tokens @ 2.0 => 33.33% / 66.67%
    const split = computeBalancedSplit(300n, {
      balances: [100n * E18, 100n * E18],
      storedRates: [E18, 2n * E18],
    });
    expect(split.amountForCoin0).toBe(100n);
    expect(split.amountForCoin1).toBe(200n);
    expect(split.coin0WeightBps).toBe(3333);
    expect(split.heavyCoinIndex).toBe(1);
  });

  it("rejects zero totalAmountIn or empty pool", () => {
    expect(() =>
      computeBalancedSplit(0n, {
        balances: [100n * E18, 100n * E18],
        storedRates: [E18, E18],
      }),
    ).toThrow(/positive/);

    expect(() =>
      computeBalancedSplit(100n, {
        balances: [0n, 0n],
        storedRates: [E18, E18],
      }),
    ).toThrow(/zero total reserve/);
  });

  it("computes LP NAV in USD accurately and handles invalid inputs", () => {
    const nav = computeCurveLpNavUsd({
      balances: [1_000_000n * E6, 1_000_000n * E18],
      decimals: [6, 18],
      pricesUsd: [1.0, 1.02],
      totalSupply: 2_000_000n * E18,
    });
    expect(nav).toBeCloseTo(1.01, 6);

    expect(
      computeCurveLpNavUsd({
        balances: [100n * E6, 100n * E18],
        decimals: [6, 18],
        pricesUsd: [1.0, 1.0],
        totalSupply: 0n,
      }),
    ).toBeNull();

    expect(
      computeCurveLpNavUsd({
        balances: [100n * E6, 100n * E18],
        decimals: [6, 18],
        pricesUsd: [0, 1.0],
        totalSupply: 100n * E18,
      }),
    ).toBeNull();
  });
});
