import {
  decodeAbiParameters,
  decodeFunctionData,
  encodeAbiParameters,
  encodeFunctionData,
  getAddress,
  type Address,
  type Hex,
} from "viem";
import { describe, expect, it } from "vitest";
import {
  applySlippageBps,
  decodeEnsoRouteSingle,
  wrapRouteSingleAsSafeRouteSingle,
} from "./calldata";
import { ENSO_NATIVE_TOKEN_ADDRESS } from "./constants";
import { ENSO_ROUTER_ABI } from "./safety";

const USDC: Address = getAddress("0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48");
const WETH: Address = getAddress("0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2");
const RECEIVER: Address = getAddress(
  "0x2222222222222222222222222222222222222222",
);
const INNER_DATA: Hex = "0xdeadbeef12345678";

function encodeRouteSingleErc20(token: Address, amount: bigint): Hex {
  const tokenData = encodeAbiParameters(
    [{ type: "address" }, { type: "uint256" }],
    [token, amount],
  );
  return encodeFunctionData({
    abi: ENSO_ROUTER_ABI,
    functionName: "routeSingle",
    args: [{ tokenType: 1, data: tokenData }, INNER_DATA],
  });
}

function encodeRouteSingleNative(amount: bigint): Hex {
  const tokenData = encodeAbiParameters([{ type: "uint256" }], [amount]);
  return encodeFunctionData({
    abi: ENSO_ROUTER_ABI,
    functionName: "routeSingle",
    args: [{ tokenType: 0, data: tokenData }, INNER_DATA],
  });
}

describe("calldata", () => {
  it("decodes ERC-20 and native routeSingle calldata and enforces expectations", () => {
    const erc20Call = encodeRouteSingleErc20(USDC, 5_000_000n);
    const decoded = decodeEnsoRouteSingle(erc20Call, {
      tokenIn: USDC,
      exactAmountIn: 5_000_000n,
      maxAmountIn: 6_000_000n,
    });
    expect(decoded.tokenType).toBe(1);
    expect(decoded.tokenAddress).toBe(USDC);
    expect(decoded.amountIn).toBe(5_000_000n);
    expect(decoded.innerData).toBe(INNER_DATA);

    expect(() =>
      decodeEnsoRouteSingle(erc20Call, { tokenIn: WETH }),
    ).toThrow(/tokenIn mismatch/);

    expect(() =>
      decodeEnsoRouteSingle(erc20Call, { exactAmountIn: 1n }),
    ).toThrow(/amountIn mismatch/);

    expect(() =>
      decodeEnsoRouteSingle(erc20Call, { maxAmountIn: 4_000_000n }),
    ).toThrow(/exceeds limit/);

    const nativeCall = encodeRouteSingleNative(10n ** 18n);
    const nativeDecoded = decodeEnsoRouteSingle(nativeCall, {
      tokenIn: ENSO_NATIVE_TOKEN_ADDRESS,
      exactAmountIn: 10n ** 18n,
    });
    expect(nativeDecoded.tokenType).toBe(0);
    expect(nativeDecoded.tokenAddress).toBe(ENSO_NATIVE_TOKEN_ADDRESS);
  });

  it("wraps routeSingle as safeRouteSingle for ERC-20 and native outputs", () => {
    const erc20Call = encodeRouteSingleErc20(USDC, 5_000_000n);
    const wrappedErc20 = wrapRouteSingleAsSafeRouteSingle({
      data: erc20Call,
      tokenOut: WETH,
      minAmountOut: 1_500_000_000_000_000n,
      receiver: RECEIVER,
      expectedTokenIn: USDC,
      expectedAmountIn: 5_000_000n,
    });

    const parsed = decodeFunctionData({
      abi: ENSO_ROUTER_ABI,
      data: wrappedErc20,
    });
    if (parsed.functionName !== "safeRouteSingle") {
      throw new Error(`Unexpected functionName: ${parsed.functionName}`);
    }
    const [tokenIn, tokenOut, receiver, inner] = parsed.args;
    expect(tokenIn.tokenType).toBe(1);
    expect(tokenOut.tokenType).toBe(1);
    const [outAddr, outMin] = decodeAbiParameters(
      [{ type: "address" }, { type: "uint256" }],
      tokenOut.data,
    );
    expect(getAddress(outAddr)).toBe(WETH);
    expect(outMin).toBe(1_500_000_000_000_000n);
    expect(getAddress(receiver)).toBe(RECEIVER);
    expect(inner).toBe(INNER_DATA);

    const wrappedNative = wrapRouteSingleAsSafeRouteSingle({
      data: erc20Call,
      tokenOut: ENSO_NATIVE_TOKEN_ADDRESS,
      minAmountOut: 2_000_000_000_000_000n,
      receiver: RECEIVER,
    });
    const parsedNative = decodeFunctionData({
      abi: ENSO_ROUTER_ABI,
      data: wrappedNative,
    });
    if (parsedNative.functionName !== "safeRouteSingle") {
      throw new Error(`Unexpected functionName: ${parsedNative.functionName}`);
    }
    expect(parsedNative.args[1].tokenType).toBe(0);
    const [nativeMin] = decodeAbiParameters(
      [{ type: "uint256" }],
      parsedNative.args[1].data,
    );
    expect(nativeMin).toBe(2_000_000_000_000_000n);

    expect(() =>
      wrapRouteSingleAsSafeRouteSingle({
        data: erc20Call,
        tokenOut: WETH,
        minAmountOut: 0n,
        receiver: RECEIVER,
      }),
    ).toThrow(/minAmountOut must be positive/);
  });

  it("applies basis-point slippage accurately", () => {
    expect(applySlippageBps(10_000n, 50)).toBe(9_950n);
    expect(applySlippageBps(10_000n, 0)).toBe(10_000n);
    expect(applySlippageBps(10_000n, 10_000)).toBe(0n);
    expect(applySlippageBps(0n, 50)).toBe(0n);
    expect(() => applySlippageBps(100n, -1)).toThrow(/Invalid slippageBps/);
    expect(() => applySlippageBps(100n, 10_001)).toThrow(/Invalid slippageBps/);
  });
});
