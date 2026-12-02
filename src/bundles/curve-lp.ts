import { getAddress, type Address } from "viem";
import { ENSO_SHORTCUTS_ADDRESS } from "../constants";
import {
  assertSafeEnsoBundleActions,
  requiresZeroFirstApproval,
} from "../safety";
import type { EnsoAmountRef, EnsoBundleAction } from "./types";

/**
 * Emits an exact ERC-20 approval action, bracketing USDT/CRV with leading and
 * trailing `approve(spender, 0)` resets so shared EnsoShortcuts never reverts
 * on stale allowances or leaves residual allowance behind.
 */
export function buildSafeApproveActions(params: {
  token: Address;
  spender: Address;
  amount: string | EnsoAmountRef;
}): { pre: EnsoBundleAction[]; post: EnsoBundleAction[] } {
  const token = getAddress(params.token);
  const spender = getAddress(params.spender);
  const zeroReset = requiresZeroFirstApproval(token);
  const zeroAction: EnsoBundleAction = {
    protocol: "enso",
    action: "call",
    args: {
      address: token.toLowerCase(),
      method: "approve",
      abi: "function approve(address spender, uint256 amount) returns (bool)",
      args: [spender, "0"],
    },
  };
  const approveAction: EnsoBundleAction = {
    protocol: "erc20",
    action: "approve",
    args: {
      token,
      spender,
      amount: params.amount,
    },
  };
  return {
    pre: zeroReset ? [zeroAction, approveAction] : [approveAction],
    post: zeroReset ? [zeroAction] : [],
  };
}

/**
 * Builds balanced 2-coin Curve LP `add_liquidity` bundle actions from `tokenIn`
 * routed into both pool coins via Enso `route`, with USDT/CRV zero-reset
 * approvals, exact `minMintAmount`, and final LP delivery to `receiver`.
 */
export function buildBalancedCurveLpAddActions(params: {
  tokenIn: Address;
  pool: Address;
  /** LP token address for legacy pools where `lpToken !== pool` (defaults to `pool`). */
  lpToken?: Address;
  coins: readonly [Address, Address];
  amountForCoin0: bigint;
  amountForCoin1: bigint;
  minMintAmount: bigint;
  receiver: Address;
  slippageBps: number;
  isStableSwapNg: boolean;
}): EnsoBundleAction[] {
  if (params.amountForCoin0 <= 0n && params.amountForCoin1 <= 0n) {
    throw new Error("At least one coin amount must be positive");
  }
  if (params.minMintAmount <= 0n) {
    throw new Error("minMintAmount must be positive");
  }

  const tokenIn = getAddress(params.tokenIn);
  const pool = getAddress(params.pool);
  const lpToken = getAddress(params.lpToken ?? params.pool);
  const coin0 = getAddress(params.coins[0]);
  const coin1 = getAddress(params.coins[1]);
  const receiver = getAddress(params.receiver);

  const actions: EnsoBundleAction[] = [];
  const push = (action: EnsoBundleAction): number => {
    actions.push(action);
    return actions.length - 1;
  };

  let coin0Arg: string | EnsoAmountRef = "0";
  if (params.amountForCoin0 > 0n) {
    if (tokenIn.toLowerCase() === coin0.toLowerCase()) {
      coin0Arg = params.amountForCoin0.toString();
    } else {
      const idx = push({
        protocol: "enso",
        action: "route",
        args: {
          tokenIn,
          tokenOut: coin0,
          amountIn: params.amountForCoin0.toString(),
          slippage: params.slippageBps,
        },
      });
      coin0Arg = { useOutputOfCallAt: idx };
    }
  }

  let coin1Arg: string | EnsoAmountRef = "0";
  if (params.amountForCoin1 > 0n) {
    if (tokenIn.toLowerCase() === coin1.toLowerCase()) {
      coin1Arg = params.amountForCoin1.toString();
    } else {
      const idx = push({
        protocol: "enso",
        action: "route",
        args: {
          tokenIn,
          tokenOut: coin1,
          amountIn: params.amountForCoin1.toString(),
          slippage: params.slippageBps,
        },
      });
      coin1Arg = { useOutputOfCallAt: idx };
    }
  }

  const postResets: EnsoBundleAction[] = [];
  if (params.amountForCoin0 > 0n) {
    const app0 = buildSafeApproveActions({
      token: coin0,
      spender: pool,
      amount: coin0Arg,
    });
    for (const a of app0.pre) push(a);
    postResets.push(...app0.post);
  }
  if (params.amountForCoin1 > 0n) {
    const app1 = buildSafeApproveActions({
      token: coin1,
      spender: pool,
      amount: coin1Arg,
    });
    for (const a of app1.pre) push(a);
    postResets.push(...app1.post);
  }

  if (params.isStableSwapNg) {
    push({
      protocol: "enso",
      action: "call",
      args: {
        address: pool.toLowerCase(),
        method: "add_liquidity",
        abi: "function add_liquidity(uint256[] _amounts, uint256 _min_mint_amount, address _receiver) returns (uint256)",
        args: [[coin0Arg, coin1Arg], params.minMintAmount.toString(), receiver],
      },
    });
  } else {
    const addIdx = push({
      protocol: "enso",
      action: "call",
      args: {
        address: pool.toLowerCase(),
        method: "add_liquidity",
        abi: "function add_liquidity(uint256[2] _amounts, uint256 _min_mint_amount) returns (uint256)",
        args: [[coin0Arg, coin1Arg], params.minMintAmount.toString()],
      },
    });
    if (receiver.toLowerCase() !== ENSO_SHORTCUTS_ADDRESS.toLowerCase()) {
      push({
        protocol: "erc20",
        action: "transfer",
        args: {
          token: lpToken,
          receiver,
          amount: { useOutputOfCallAt: addIdx },
        },
      });
    }
  }

  for (const reset of postResets) push(reset);

  assertSafeEnsoBundleActions(actions, "balanced Curve LP add bundle");
  return actions;
}
