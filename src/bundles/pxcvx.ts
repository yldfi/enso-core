import { getAddress, type Address } from "viem";
import {
  CVX_ADDRESS,
  ENSO_SHORTCUTS_ADDRESS,
  LPX_CVX_ADDRESS,
  PX_CVX_ADDRESS,
} from "../constants";
import { assertSafeEnsoBundleActions } from "../safety";
import type { EnsoBundleAction } from "./types";

/**
 * Builds an Enso Router-mode bundle that swaps `tokenIn` -> `CVX`, approves
 * Pirex `lpxCVX`, executes `lpxCVX.swap` into `pxCVX` with `minReceived`, and
 * sweeps the resulting `pxCVX` from `EnsoShortcuts` to `receiver`.
 */
export function buildPxCvxBundleActions(params: {
  tokenIn: Address;
  amountIn: bigint;
  minPxCvxOut: bigint;
  receiver: Address;
  slippageBps: number;
}): EnsoBundleAction[] {
  if (params.amountIn <= 0n) {
    throw new Error("pxCVX bundle amountIn must be positive");
  }
  if (params.minPxCvxOut <= 0n) {
    throw new Error("pxCVX bundle minPxCvxOut must be positive");
  }
  if (
    !Number.isInteger(params.slippageBps) ||
    params.slippageBps < 1 ||
    params.slippageBps > 5000
  ) {
    throw new Error("pxCVX bundle slippageBps must be between 1 and 5000");
  }

  const receiver = getAddress(params.receiver);
  const actions: EnsoBundleAction[] = [
    {
      protocol: "enso",
      action: "route",
      args: {
        tokenIn: getAddress(params.tokenIn),
        tokenOut: CVX_ADDRESS,
        amountIn: params.amountIn.toString(),
        slippage: params.slippageBps,
      },
    },
    {
      protocol: "erc20",
      action: "approve",
      args: {
        token: CVX_ADDRESS,
        spender: LPX_CVX_ADDRESS,
        amount: { useOutputOfCallAt: 0 },
      },
    },
    {
      protocol: "enso",
      action: "call",
      args: {
        address: LPX_CVX_ADDRESS.toLowerCase(),
        method: "swap",
        abi: "function swap(uint8 source, uint256 amount, uint256 minReceived, uint256 fromIndex, uint256 toIndex)",
        args: [
          "0",
          { useOutputOfCallAt: 0 },
          params.minPxCvxOut.toString(),
          "0",
          "1",
        ],
      },
    },
    {
      protocol: "enso",
      action: "call",
      args: {
        address: PX_CVX_ADDRESS.toLowerCase(),
        method: "balanceOf",
        abi: "function balanceOf(address account) view returns (uint256)",
        args: [ENSO_SHORTCUTS_ADDRESS],
      },
    },
    {
      protocol: "erc20",
      action: "transfer",
      args: {
        token: PX_CVX_ADDRESS,
        receiver,
        amount: { useOutputOfCallAt: 3 },
      },
    },
  ];

  assertSafeEnsoBundleActions(actions, "pxCVX bundle");
  return actions;
}
