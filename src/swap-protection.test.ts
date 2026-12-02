import { describe, expect, it } from "vitest";
import {
  MAX_SAFE_SLIPPAGE_BPS,
  assertProtectedEnsoBundleActions,
  assertSafeSlippageBps,
} from "./swap-protection";

describe("swap-protection", () => {
  it("validates integer slippage bounds", () => {
    expect(() => assertSafeSlippageBps(50)).not.toThrow();
    expect(() => assertSafeSlippageBps("500")).not.toThrow();
    expect(() => assertSafeSlippageBps(MAX_SAFE_SLIPPAGE_BPS)).not.toThrow();
    expect(() => assertSafeSlippageBps(-1)).toThrow(/Unsafe Enso action/);
    expect(() => assertSafeSlippageBps(5001)).toThrow(/Unsafe Enso action/);
    expect(() => assertSafeSlippageBps("1.5")).toThrow(/Unsafe Enso action/);
  });

  it("enforces explicit protection on route, swap, raw call, and balance actions", () => {
    expect(() =>
      assertProtectedEnsoBundleActions([
        {
          protocol: "enso",
          action: "route",
          args: { tokenIn: "0x1", tokenOut: "0x2", amountIn: "10", slippage: 50 },
        },
      ]),
    ).not.toThrow();

    expect(() =>
      assertProtectedEnsoBundleActions([
        {
          protocol: "enso",
          action: "route",
          args: { tokenIn: "0x1", tokenOut: "0x2", amountIn: "10" },
        },
      ]),
    ).toThrow(/exactly one of slippage or minAmountOut/);

    expect(() =>
      assertProtectedEnsoBundleActions([
        {
          protocol: "enso",
          action: "call",
          args: {
            address: "0x1",
            method: "add_liquidity",
            args: [["100", "100"], "0"],
          },
        },
      ]),
    ).toThrow(/must be greater than zero/);

    expect(() =>
      assertProtectedEnsoBundleActions([
        {
          protocol: "enso",
          action: "balance",
          args: { token: "0x1", account: "0x2" },
        },
      ]),
    ).toThrow(/balance must not specify account/);

    expect(() =>
      assertProtectedEnsoBundleActions(
        [
          {
            protocol: "enso",
            action: "balance",
            args: { token: "0x1", account: "0x2" },
          },
        ],
        { allowBalanceAccount: true },
      ),
    ).not.toThrow();
  });
});
