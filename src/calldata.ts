import {
  decodeAbiParameters,
  decodeFunctionData,
  encodeAbiParameters,
  encodeFunctionData,
  getAddress,
  type Address,
  type Hex,
} from "viem";
import { ENSO_NATIVE_TOKEN_ADDRESS } from "./constants";
import { ENSO_ROUTER_ABI } from "./safety";

export interface DecodedEnsoRouteSingle {
  tokenType: number;
  tokenData: Hex;
  tokenAddress?: Address;
  amountIn?: bigint;
  innerData: Hex;
}

/**
 * Decodes EnsoRouter V2 `routeSingle((uint8 tokenType, bytes data), bytes)`
 * calldata and optionally asserts `tokenIn` address and amount match expectations.
 */
export function decodeEnsoRouteSingle(
  data: Hex,
  expected?: {
    tokenIn?: string;
    exactAmountIn?: bigint;
    maxAmountIn?: bigint;
    context?: string;
  },
): DecodedEnsoRouteSingle {
  const ctx = expected?.context ?? "Enso routeSingle";
  let decoded: ReturnType<typeof decodeFunctionData<typeof ENSO_ROUTER_ABI>>;
  try {
    decoded = decodeFunctionData({
      abi: ENSO_ROUTER_ABI,
      data,
    });
  } catch {
    throw new Error(`${ctx}: failed to decode Enso routeSingle calldata`);
  }
  if (decoded.functionName !== "routeSingle") {
    throw new Error(
      `${ctx}: expected Enso routeSingle calldata, got ${decoded.functionName}`,
    );
  }
  const [tokenIn, innerData] = decoded.args;
  const tokenType = Number(tokenIn.tokenType);
  const tokenData = tokenIn.data;

  let tokenAddress: Address | undefined;
  let amountIn: bigint | undefined;

  if (tokenType === 0) {
    tokenAddress = ENSO_NATIVE_TOKEN_ADDRESS;
    const [amt] = decodeAbiParameters([{ type: "uint256" }], tokenData);
    amountIn = amt;
  } else if (tokenType === 1) {
    const [addr, amt] = decodeAbiParameters(
      [{ type: "address" }, { type: "uint256" }],
      tokenData,
    );
    tokenAddress = getAddress(addr);
    amountIn = amt;
  }

  if (expected?.tokenIn) {
    const expectedAddr = getAddress(expected.tokenIn);
    if (
      !tokenAddress ||
      tokenAddress.toLowerCase() !== expectedAddr.toLowerCase()
    ) {
      throw new Error(
        `${ctx}: routeSingle tokenIn mismatch (expected ${expectedAddr}, got ${tokenAddress ?? "unknown"})`,
      );
    }
  }
  if (
    expected?.exactAmountIn !== undefined &&
    amountIn !== expected.exactAmountIn
  ) {
    throw new Error(
      `${ctx}: routeSingle amountIn mismatch (expected ${expected.exactAmountIn.toString()}, got ${amountIn?.toString() ?? "unknown"})`,
    );
  }
  if (
    expected?.maxAmountIn !== undefined &&
    (amountIn === undefined || amountIn > expected.maxAmountIn)
  ) {
    throw new Error(
      `${ctx}: routeSingle amountIn exceeds limit (max ${expected.maxAmountIn.toString()}, got ${amountIn?.toString() ?? "unknown"})`,
    );
  }

  return {
    tokenType,
    tokenData,
    tokenAddress,
    amountIn,
    innerData,
  };
}

/**
 * Re-wraps an EnsoRouter V2 `routeSingle(tokenIn, innerData)` call into
 * `safeRouteSingle(tokenIn, tokenOut, receiver, innerData)` so EnsoRouter
 * enforces an on-chain balance-delta floor (`after - before >= minAmountOut`)
 * for `receiver` regardless of the inner Weiroll script.
 */
export function wrapRouteSingleAsSafeRouteSingle(params: {
  data: Hex;
  tokenOut: string;
  minAmountOut: bigint;
  receiver: string;
  expectedTokenIn?: string;
  expectedAmountIn?: bigint;
  context?: string;
}): Hex {
  if (params.minAmountOut <= 0n) {
    throw new Error(
      `${params.context ?? "Enso safeRouteSingle"}: minAmountOut must be positive`,
    );
  }
  const receiver = getAddress(params.receiver);
  const tokenOutAddr = getAddress(params.tokenOut);
  const decoded = decodeEnsoRouteSingle(params.data, {
    tokenIn: params.expectedTokenIn,
    exactAmountIn: params.expectedAmountIn,
    context: params.context ?? "Enso safeRouteSingle",
  });

  const isNativeOut =
    tokenOutAddr.toLowerCase() === ENSO_NATIVE_TOKEN_ADDRESS.toLowerCase();
  const tokenOutStruct = isNativeOut
    ? {
        tokenType: 0,
        data: encodeAbiParameters([{ type: "uint256" }], [params.minAmountOut]),
      }
    : {
        tokenType: 1,
        data: encodeAbiParameters(
          [{ type: "address" }, { type: "uint256" }],
          [tokenOutAddr, params.minAmountOut],
        ),
      };

  return encodeFunctionData({
    abi: ENSO_ROUTER_ABI,
    functionName: "safeRouteSingle",
    args: [
      { tokenType: decoded.tokenType, data: decoded.tokenData },
      tokenOutStruct,
      receiver,
      decoded.innerData,
    ],
  });
}

/** Applies basis-point slippage down (`floor(amount * (10_000 - bps) / 10_000)`). */
export function applySlippageBps(amount: bigint, slippageBps: number): bigint {
  if (
    !Number.isInteger(slippageBps) ||
    slippageBps < 0 ||
    slippageBps > 10_000
  ) {
    throw new Error(`Invalid slippageBps: ${slippageBps}`);
  }
  if (amount <= 0n) return 0n;
  return (amount * BigInt(10_000 - slippageBps)) / 10_000n;
}
