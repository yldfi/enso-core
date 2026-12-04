import { stableswapExact } from "@yldfi/curve-amm-math";
import { describe, expect, it } from "vitest";
import {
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
  type CurveLiquidityParams,
} from "./guard";

const E18 = CURVE_LP_SCALE;

// Mainnet yscvxCRV/CRV StableSwap-NG pool at block 26,549,292 (~91% yscvxCRV by value).
const POOL: CurveLiquidityParams = {
  variant: "ng",
  balances: [5_265_858446860287548863n, 115_368_998127219834536395n],
  rates: [E18, 1_154770690925404487n],
  A: 50n,
  ampPrecise: 5000n,
  fee: 15_000_000n,
  offpegFeeMultiplier: 20_000_000_000n,
  adminFee: 5_000_000_000n,
  totalSupply: 122_183_863943675824143193n,
};

// yscvxCRV wei per gas unit: 4 gwei, ETH ~ 9,580 CRV, 1 CRV ~ 2.07 yscvxCRV.
const GAS_4_GWEI = 79_000_000_000_000n;
const GAS_0_5_GWEI = GAS_4_GWEI / 8n;

describe("curve-lp guard maths", () => {
  it("quotes the pool's bid and treats a single-sided deposit as moving it down", () => {
    const bid = curveBidForCoin(POOL, 1, E18);
    // on-chain get_dy(1, 0, 1e18) at the replayed block
    expect(bid).toBe(480_183_862_881_131_703n);
    expect(curveDepositBidMoveBps(POOL, 1, 1_000n * E18)).toBeGreaterThan(80n);
    expect(curveDepositBidMoveBps(POOL, 1, 1_000n * E18)).toBeLessThan(95n);
    expect(bid).toBe(stableswapExact.getDyVariant(POOL, 1, 0, E18));
    expect(curveDepositBidMoveBps(POOL, 1, 1_000n * E18)).toBeGreaterThan(0n);
    // depositing coin 0 does not lower the bid for coin 1
    expect(curveDepositBidMoveBps(POOL, 1, 0n)).toBe(0n);
  });

  it("counts only the widening of the gap to a reference bid", () => {
    const bid = curveBidForCoin(POOL, 1, E18);
    const above = (bid * 12_000n) / 10_000n; // market 20% above the pool's bid
    const below = (bid * 8_000n) / 10_000n; // market 20% below
    // market exit price of yscvxCRV in CRV at the replayed block
    const marketBid = 470_333_162_233_236_396n;
    expect(curveDepositOvershootIncreaseBps(POOL, 1, 1_000n * E18, marketBid)).toBe(0n);
    const large = curveDepositOvershootIncreaseBps(POOL, 1, 10_000n * E18, marketBid);
    expect(large).toBeGreaterThan(600n);
    expect(large).toBeLessThan(680n);

    const widening = curveDepositOvershootIncreaseBps(POOL, 1, 1_000n * E18, above);
    expect(widening).toBeGreaterThan(0n);
    // a pool already above the reference cannot overshoot further on the same side
    expect(curveDepositOvershootIncreaseBps(POOL, 1, 1_000n * E18, below)).toBe(0n);
    // no deposit, no reference or no unit price => no comparison
    expect(curveDepositOvershootIncreaseBps(POOL, 1, 0n, above)).toBe(0n);
    expect(curveDepositOvershootIncreaseBps(POOL, 1, 1_000n * E18, 0n)).toBe(0n);
  });

  it("measures deviation in either direction, counting only the increase", () => {
    const bid = curveBidForCoin(POOL, 1, E18);
    const reference = (bid * 11_000n) / 10_000n;
    const widened = curveDepositDeviationIncreaseBps(
      POOL,
      [0n, 1_000n * E18],
      1,
      reference,
    );
    expect(widened).toBeGreaterThan(0n);
    expect(curveDepositDeviationIncreaseBps(POOL, [0n, 0n], 1, reference)).toBe(0n);
    // depositing both coins in ratio moves the bid toward the reference: 0
    const balanced = curveDepositDeviationIncreaseBps(
      POOL,
      [(POOL.balances[0] * 100n) / 10_000n, (POOL.balances[1] * 100n) / 10_000n],
      1,
      reference,
    );
    expect(balanced).toBe(0n);
  });

  it("matches the exact pool maths for mint, withdraw and the heavier coin", () => {
    const amounts: [bigint, bigint] = [1_000n * E18, 22_000n * E18];
    expect(calcExpectedLpMint(POOL, amounts)).toBe(
      stableswapExact.calcAddLiquidityExact(POOL, amounts).lpAmount,
    );
    expect(calcExpectedLpMint(POOL, [0n, 0n])).toBe(0n);
    expect(calcExpectedWithdrawOneCoin(POOL, 1_000n * E18, 1)).toBeGreaterThan(0n);
    expect(calcExpectedWithdrawOneCoin(POOL, 0n, 1)).toBe(0n);
    // rate-adjusted: coin 1 dominates by value
    expect(heavierCoinIndex(POOL)).toBe(1);
  });

  it("splits input onto the pool ratio and collapses dust legs", () => {
    const split = computeBalancedCurveSplit(1_000n * E18, [300n * E18, 700n * E18], E18);
    expect(split.forCoin0 + split.forCoin1).toBe(1_000n * E18);
    expect(split.forCoin1).toBeGreaterThan(699n * E18);
    expect(split.forCoin1).toBeLessThan(701n * E18);
    // a 0.1% leg is dust and collapses to single-sided
    const dust = computeBalancedCurveSplit(1_000n * E18, [1n * E18, 999n * E18], E18);
    expect(dust.forCoin0).toBe(0n);
    expect(dust.forCoin1).toBe(1_000n * E18);
    expect(() => computeBalancedCurveSplit(0n, [1n * E18, 1n * E18], E18)).toThrow();
  });
});

describe("selectBalancedZapInMode", () => {
  it("does not let the price guard force a route that costs more than the bound, counting gas", () => {
    const base = {
      amountIn: 1_000n * E18,
      directLp: 1_000n * E18,
      balancedExtraGas: 625_000n,
      directOvershootIncreaseBps: 900n,
      unitGasCostInInput: null,
    };
    expect(
      selectBalancedZapInMode({ ...base, balancedLp: (base.directLp * 98n) / 100n }),
    ).toEqual({ useBalanced: false, reason: "guard-too-costly" });
    expect(
      selectBalancedZapInMode({ ...base, balancedLp: (base.directLp * 9_995n) / 10_000n }),
    ).toEqual({ useBalanced: true, reason: "price-guard" });
    expect(
      selectBalancedZapInMode({
        ...base,
        balancedLp: (base.directLp * 9_995n) / 10_000n,
        unitGasCostInInput: GAS_0_5_GWEI,
      }),
    ).toEqual({ useBalanced: true, reason: "price-guard" });
    expect(
      selectBalancedZapInMode({
        ...base,
        balancedLp: (base.directLp * 9_995n) / 10_000n,
        unitGasCostInInput: GAS_4_GWEI,
      }),
    ).toEqual({ useBalanced: false, reason: "guard-too-costly" });
  });

  const small = {
    amountIn: 1_000n * E18,
    directLp: 966_829_347n * 10n ** 9n,
    balancedLp: 965_384_267n * 10n ** 9n,
  };
  const large = {
    amountIn: 10_000n * E18,
    directLp: 9_635_481_318n * 10n ** 9n,
    balancedLp: 9_653_842_667n * 10n ** 9n,
  };
  const redeemGas = 625_000n;

  it("keeps the small deposit single-sided with and without live gas", () => {
    expect(
      selectBalancedZapInMode({
        ...small,
        balancedExtraGas: redeemGas,
        unitGasCostInInput: null,
        directOvershootIncreaseBps: 0n,
      }),
    ).toEqual({ useBalanced: false, reason: "gas-unavailable" });
    expect(
      selectBalancedZapInMode({
        ...small,
        balancedExtraGas: redeemGas,
        unitGasCostInInput: GAS_4_GWEI,
        directOvershootIncreaseBps: 0n,
      }),
    ).toEqual({ useBalanced: false, reason: "net-of-gas" });
  });

  it("forces the balanced route when the direct one would push the pool off market", () => {
    expect(
      selectBalancedZapInMode({
        ...large,
        balancedExtraGas: redeemGas,
        unitGasCostInInput: GAS_4_GWEI,
        directOvershootIncreaseBps: 638n,
      }),
    ).toEqual({ useBalanced: true, reason: "price-guard" });
    expect(
      selectBalancedZapInMode({
        ...large,
        balancedExtraGas: redeemGas,
        unitGasCostInInput: GAS_4_GWEI * 100n,
        directOvershootIncreaseBps: 638n,
      }),
    ).toEqual({ useBalanced: false, reason: "guard-too-costly" });
  });

  it("falls back to the fixed LP advantage rule without gas pricing", () => {
    expect(
      selectBalancedZapInMode({
        ...large,
        balancedExtraGas: redeemGas,
        unitGasCostInInput: null,
        directOvershootIncreaseBps: null,
      }),
    ).toEqual({ useBalanced: true, reason: "gas-unavailable" });
  });

  it("compares LP net of gas when the price guard does not apply", () => {
    expect(
      selectBalancedZapInMode({
        ...large,
        balancedExtraGas: redeemGas,
        unitGasCostInInput: GAS_4_GWEI,
        directOvershootIncreaseBps: null,
      }),
    ).toEqual({ useBalanced: false, reason: "net-of-gas" });
    expect(
      selectBalancedZapInMode({
        ...large,
        balancedExtraGas: redeemGas,
        unitGasCostInInput: GAS_0_5_GWEI,
        directOvershootIncreaseBps: null,
      }),
    ).toEqual({ useBalanced: true, reason: "net-of-gas" });
  });

  it("never picks balanced when there is no balanced quote", () => {
    expect(
      selectBalancedZapInMode({
        ...large,
        balancedLp: 0n,
        balancedExtraGas: redeemGas,
        unitGasCostInInput: GAS_4_GWEI,
        directOvershootIncreaseBps: 900n,
      }),
    ).toEqual({ useBalanced: false, reason: "no-balanced-option" });
  });

  it("accepts caller-supplied limits", () => {
    expect(
      selectBalancedZapInMode({
        ...large,
        balancedExtraGas: redeemGas,
        unitGasCostInInput: null,
        directOvershootIncreaseBps: 300n,
        limits: { maxDirectOvershootBps: 250n },
      }),
    ).toEqual({ useBalanced: true, reason: "price-guard" });
    expect(DEFAULT_LP_GUARD_LIMITS.maxUnpricedBidMoveBps).toBe(200n);
  });
});

describe("selectBetterExitVenue", () => {
  it("prefers the higher gross output without gas pricing, ties to the second option", () => {
    const gas = { gasUnits: 200_000n };
    expect(
      selectBetterExitVenue({
        first: { out: 483n * E18, ...gas },
        second: { out: 488n * E18, ...gas },
        unitGasCost: null,
      }),
    ).toBe("second");
    expect(
      selectBetterExitVenue({
        first: { out: 490n * E18, ...gas },
        second: { out: 488n * E18, ...gas },
        unitGasCost: null,
      }),
    ).toBe("first");
    expect(
      selectBetterExitVenue({
        first: { out: 488n * E18, ...gas },
        second: { out: 488n * E18, ...gas },
        unitGasCost: null,
      }),
    ).toBe("second");
  });

  it("compares net of each leg's gas when the cost is known", () => {
    const crvPerGas = 38_000_000_000_000n; // CRV wei per gas, ~4 gwei and ETH ~9,580 CRV
    const gasGap = (680_000n - 180_000n) * crvPerGas;
    const curveOut = 488n * E18;
    // the cheaper leg gives up less than its gas saving => wins
    expect(
      selectBetterExitVenue({
        first: { out: curveOut - gasGap / 2n, gasUnits: 180_000n },
        second: { out: curveOut, gasUnits: 680_000n },
        unitGasCost: crvPerGas,
      }),
    ).toBe("first");
    // the same gross quotes without gas pricing => the higher output wins
    expect(
      selectBetterExitVenue({
        first: { out: curveOut - gasGap / 2n, gasUnits: 180_000n },
        second: { out: curveOut, gasUnits: 680_000n },
        unitGasCost: null,
      }),
    ).toBe("second");
    // once the cheaper leg gives up more than its gas saving, the higher output wins
    expect(
      selectBetterExitVenue({
        first: { out: curveOut - gasGap * 2n, gasUnits: 180_000n },
        second: { out: curveOut, gasUnits: 680_000n },
        unitGasCost: crvPerGas,
      }),
    ).toBe("second");
  });

  it("never returns an option without a quote", () => {
    const gas = { gasUnits: 1n };
    expect(
      selectBetterExitVenue({
        first: { out: 0n, ...gas },
        second: { out: 0n, ...gas },
        unitGasCost: null,
      }),
    ).toBeNull();
    expect(
      selectBetterExitVenue({
        first: { out: 0n, ...gas },
        second: { out: 5n, ...gas },
        unitGasCost: null,
      }),
    ).toBe("second");
    expect(
      selectBetterExitVenue({
        first: { out: 5n, ...gas },
        second: { out: 0n, ...gas },
        unitGasCost: 38_000_000_000_000n,
      }),
    ).toBe("first");
  });
});
