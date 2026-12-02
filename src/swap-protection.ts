import type { EnsoBundleAction } from "./bundles/types";

export const MAX_SAFE_SLIPPAGE_BPS = 5_000;

const INTEGER_RE = /^\d+$/;
const RAW_SWAP_MIN_AMOUNT_INDEX: Readonly<Record<string, number>> = {
  exchange: 3,
  exchange_underlying: 3,
  exchange_multiple: 3,
  swap: 2,
  exactInputSingle: 4,
  add_liquidity: 1,
  remove_liquidity_one_coin: 2,
};

function fail(message: string): never {
  throw new Error(`Unsafe Enso action: ${message}`);
}

export function assertSafeSlippageBps(
  value: unknown,
  field = "slippage",
): asserts value is string | number {
  const isIntegerString = typeof value === "string" && INTEGER_RE.test(value);
  const isIntegerNumber =
    typeof value === "number" && Number.isSafeInteger(value);

  if (!isIntegerString && !isIntegerNumber) {
    fail(`${field} must be an integer number of basis points`);
  }

  const bps = Number(value);
  if (bps < 0 || bps > MAX_SAFE_SLIPPAGE_BPS) {
    fail(
      `${field} must be between 0 and ${MAX_SAFE_SLIPPAGE_BPS} basis points`,
    );
  }
}

function assertPositiveLiteralAmount(value: unknown, field: string): void {
  if (Array.isArray(value)) {
    if (value.length === 0) {
      fail(`${field} must contain at least one positive amount`);
    }
    value.forEach((amount, index) => {
      assertPositiveLiteralAmount(amount, `${field}[${index}]`);
    });
    return;
  }

  try {
    const isIntegerString =
      typeof value === "string" && INTEGER_RE.test(value);
    const isIntegerNumber =
      typeof value === "number" && Number.isSafeInteger(value);
    if (
      typeof value !== "bigint" &&
      !isIntegerString &&
      !isIntegerNumber
    ) {
      fail(`${field} must be a positive literal amount`);
    }
    if (BigInt(value) <= 0n) {
      fail(`${field} must be greater than zero`);
    }
  } catch (error) {
    if (
      error instanceof Error &&
      error.message.startsWith("Unsafe Enso action:")
    ) {
      throw error;
    }
    fail(`${field} must be a positive literal amount`);
  }
}

function assertRouteProtection(
  action: Partial<EnsoBundleAction>,
  index: number,
): void {
  const args = action.args ?? {};
  const hasSlippage = args.slippage !== undefined;
  const hasMinAmountOut = args.minAmountOut !== undefined;

  if (hasSlippage === hasMinAmountOut) {
    fail(
      `actions[${index}] ${action.action} must specify exactly one of slippage or minAmountOut`,
    );
  }

  if (hasSlippage) {
    assertSafeSlippageBps(args.slippage, `actions[${index}].args.slippage`);
    return;
  }

  assertPositiveLiteralAmount(
    args.minAmountOut,
    `actions[${index}].args.minAmountOut`,
  );
}

function assertRawSwapProtection(
  action: Partial<EnsoBundleAction>,
  index: number,
): void {
  const args = action.args ?? {};
  const method = args.method;
  if (typeof method !== "string") return;

  const minAmountIndex = RAW_SWAP_MIN_AMOUNT_INDEX[method];
  if (minAmountIndex === undefined) return;

  const callArgs = args.args;
  if (!Array.isArray(callArgs)) {
    fail(`actions[${index}] ${method} call is missing its argument list`);
  }

  assertPositiveLiteralAmount(
    callArgs[minAmountIndex],
    `actions[${index}] ${method} minimum output`,
  );
}

/**
 * Rejects executable Enso bundle market conversions that omit an explicit
 * output bound (`slippage` or `minAmountOut`), guards raw swap `call` actions
 * against zero minimum outputs, and blocks unsafe `enso:balance` usage.
 */
export function assertProtectedEnsoBundleActions(
  actions: readonly Partial<EnsoBundleAction>[],
  options?: { allowBalanceAccount?: boolean },
): void {
  actions.forEach((action, index) => {
    if (action.protocol !== "enso") return;
    const args = action.args ?? {};

    if (action.action === "route" || action.action === "swap") {
      assertRouteProtection(action, index);
      return;
    }

    if (action.action === "minamountout") {
      assertPositiveLiteralAmount(
        args.minAmountOut,
        `actions[${index}].args.minAmountOut`,
      );
      if (
        typeof args.amountOut !== "object" ||
        args.amountOut === null ||
        !("useOutputOfCallAt" in args.amountOut)
      ) {
        fail(
          `actions[${index}].args.amountOut must reference a previous action output`,
        );
      }
      return;
    }

    if (action.action === "slippage") {
      assertSafeSlippageBps(args.bps, `actions[${index}].args.bps`);
      if (
        typeof args.amountOut !== "object" ||
        args.amountOut === null ||
        !("useOutputOfCallAt" in args.amountOut)
      ) {
        fail(
          `actions[${index}].args.amountOut must reference a previous action output`,
        );
      }
      return;
    }

    if (action.action === "balance") {
      if (args.estimate !== undefined) {
        fail(
          `actions[${index}] balance must not specify estimate (triggers unsafe Enso Shortcuts approval)`,
        );
      }
      if (args.account !== undefined && !options?.allowBalanceAccount) {
        fail(
          `actions[${index}] balance must not specify account or estimate (triggers unsafe Enso Shortcuts approval)`,
        );
      }
      return;
    }

    if (action.action === "call") {
      assertRawSwapProtection(action, index);
    }
  });
}
