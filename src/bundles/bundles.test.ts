import { getAddress, type Address } from "viem";
import { describe, expect, it } from "vitest";
import {
  CVX_ADDRESS,
  ENSO_SHORTCUTS_ADDRESS,
  LPX_CVX_ADDRESS,
  PX_CVX_ADDRESS,
} from "../constants";
import {
  buildBalancedCurveLpAddActions,
  buildSafeApproveActions,
} from "./curve-lp";
import { buildPxCvxBundleActions } from "./pxcvx";

const USDC: Address = getAddress("0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48");
const USDT: Address = getAddress("0xdAC17F958D2ee523a2206206994597C13D831ec7");
const CRVUSD: Address = getAddress("0xf939E0A03FB07F59A73314E73794Be0E57ac1b4E");
const POOL: Address = getAddress("0x971add32Ea87f10bD192671630be3BE8A11b8623");
const LEGACY_LP: Address = getAddress(
  "0x7777777777777777777777777777777777777777",
);
const RECEIVER: Address = getAddress(
  "0x1111111111111111111111111111111111111111",
);

describe("bundles", () => {
  it("brackets USDT/CRV approvals with zero resets in buildSafeApproveActions", () => {
    const usdtApprove = buildSafeApproveActions({
      token: USDT,
      spender: POOL,
      amount: "1000",
    });
    expect(usdtApprove.pre).toHaveLength(2);
    expect(usdtApprove.pre[0].action).toBe("call");
    expect(usdtApprove.pre[1].action).toBe("approve");
    expect(usdtApprove.post).toHaveLength(1);
    expect(usdtApprove.post[0].args.args).toEqual([POOL, "0"]);

    const usdcApprove = buildSafeApproveActions({
      token: USDC,
      spender: POOL,
      amount: "1000",
    });
    expect(usdcApprove.pre).toHaveLength(1);
    expect(usdcApprove.post).toHaveLength(0);
  });

  it("builds a safe pxCVX bundle routing tokenIn -> CVX -> lpxCVX.swap -> sweep", () => {
    const actions = buildPxCvxBundleActions({
      tokenIn: USDC,
      amountIn: 5_000_000n,
      minPxCvxOut: 1_000n,
      receiver: RECEIVER,
      slippageBps: 50,
    });
    expect(actions).toHaveLength(5);
    expect(actions[0].args.tokenOut).toBe(CVX_ADDRESS);
    expect(actions[1].args.spender).toBe(LPX_CVX_ADDRESS);
    expect(actions[2].args.method).toBe("swap");
    expect(actions[3].args.address).toBe(PX_CVX_ADDRESS.toLowerCase());
    expect(actions[3].args.args).toEqual([ENSO_SHORTCUTS_ADDRESS]);
    expect(actions[4].args.receiver).toBe(RECEIVER);
    expect(actions[4].args.amount).toEqual({ useOutputOfCallAt: 3 });

    expect(() =>
      buildPxCvxBundleActions({
        tokenIn: USDC,
        amountIn: 0n,
        minPxCvxOut: 1n,
        receiver: RECEIVER,
        slippageBps: 50,
      }),
    ).toThrow(/amountIn/);
  });

  it("builds a balanced StableSwap-NG bundle with USDT zero-reset bracketing", () => {
    const actions = buildBalancedCurveLpAddActions({
      tokenIn: USDC,
      pool: POOL,
      coins: [USDT, CRVUSD],
      amountForCoin0: 400n,
      amountForCoin1: 600n,
      minMintAmount: 950n,
      receiver: RECEIVER,
      slippageBps: 50,
      isStableSwapNg: true,
    });

    // 2 routes + (zero + approve USDT) + (approve CRVUSD) + add_liquidity + trailing zero USDT = 7
    expect(actions).toHaveLength(7);
    expect(actions[0].action).toBe("route");
    expect(actions[1].action).toBe("route");
    expect(actions[2].args.method).toBe("approve");
    expect(actions[2].args.args).toEqual([POOL, "0"]);
    expect(actions[5].args.method).toBe("add_liquidity");
    expect(actions[5].args.args).toEqual([
      [{ useOutputOfCallAt: 0 }, { useOutputOfCallAt: 1 }],
      "950",
      RECEIVER,
    ]);
    expect(actions[6].args.method).toBe("approve");
    expect(actions[6].args.args).toEqual([POOL, "0"]);
  });

  it("transfers distinct lpToken on legacy Curve pools and skips routing when tokenIn === coin0", () => {
    const actions = buildBalancedCurveLpAddActions({
      tokenIn: USDC,
      pool: POOL,
      lpToken: LEGACY_LP,
      coins: [USDC, CRVUSD],
      amountForCoin0: 500n,
      amountForCoin1: 500n,
      minMintAmount: 900n,
      receiver: RECEIVER,
      slippageBps: 50,
      isStableSwapNg: false,
    });

    // 1 route (only coin1) + 2 approves + legacy add_liquidity + erc20 transfer(LEGACY_LP) = 5
    expect(actions).toHaveLength(5);
    expect(actions[0].action).toBe("route");
    expect(actions[0].args.tokenOut).toBe(CRVUSD);
    expect(actions[3].args.method).toBe("add_liquidity");
    expect(actions[3].args.args).toEqual([["500", { useOutputOfCallAt: 0 }], "900"]);
    expect(actions[4]).toEqual({
      protocol: "erc20",
      action: "transfer",
      args: {
        token: LEGACY_LP,
        receiver: RECEIVER,
        amount: { useOutputOfCallAt: 3 },
      },
    });
  });
});
