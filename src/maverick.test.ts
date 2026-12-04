import { describe, expect, it } from "vitest";
import {
  DEFAULT_MAVERICK_QUOTE_TICK_SPAN,
  isMaverickPartialFill,
  maverickTickLimit,
} from "./maverick";
import { QuoteUnavailableError, requirePositiveQuote, requireQuote } from "./quotes";

describe("maverickTickLimit", () => {
  it("bounds the tick window in the direction of the swap", () => {
    expect(maverickTickLimit(true)).toBe(DEFAULT_MAVERICK_QUOTE_TICK_SPAN);
    expect(maverickTickLimit(false)).toBe(-DEFAULT_MAVERICK_QUOTE_TICK_SPAN);
    expect(maverickTickLimit(true, 1_000)).toBe(1_000);
    expect(maverickTickLimit(false, 1_000)).toBe(-1_000);
  });

  it("rejects spans that would disable the bound", () => {
    expect(() => maverickTickLimit(true, 0)).toThrow();
    expect(() => maverickTickLimit(true, -1)).toThrow();
    expect(() => maverickTickLimit(true, 1.5)).toThrow();
    expect(() => maverickTickLimit(true, 2_147_483_648)).toThrow();
  });
});

describe("isMaverickPartialFill", () => {
  it("passes a full fill and rejects a tick-limit stop or empty output", () => {
    expect(isMaverickPartialFill(100n, 100n, 50n)).toBe(false);
    expect(isMaverickPartialFill(100n, 99n, 50n)).toBe(true);
    expect(isMaverickPartialFill(100n, 100n, 0n)).toBe(true);
  });
});

describe("fail-closed quote helpers", () => {
  it("returns present values and throws a typed error otherwise", () => {
    expect(requireQuote(5n, "leg")).toBe(5n);
    expect(requireQuote(0n, "leg")).toBe(0n);
    expect(requireQuote("x", "leg")).toBe("x");
    expect(() => requireQuote(null, "the Maverick leg")).toThrow(QuoteUnavailableError);
    expect(() => requireQuote(undefined, "the Maverick leg")).toThrow(
      /Could not quote the Maverick leg/,
    );
    expect(() => requirePositiveQuote(0n, "the Curve leg")).toThrow(QuoteUnavailableError);
    expect(requirePositiveQuote(1n, "the Curve leg")).toBe(1n);
  });
});
