/**
 * Maverick V2 quoting constants.
 *
 * The pool's `calculateSwap` takes an `int32 tickLimit`. Zero reverts when the
 * swap would leave the active tick region; the `int32` extremes (the obvious
 * "no limit") make a swap larger than the pool's depth walk empty ticks until
 * the node gives up, which on a public provider costs seconds and trips client
 * timeouts. A bounded window returns a partial fill in milliseconds instead,
 * which the caller rejects with the quote's own `usedIn < amountIn` check.
 */
export const DEFAULT_MAVERICK_QUOTE_TICK_SPAN = 10_000;

/**
 * Tick limit for a quote, bounded to `span` ticks on the side the swap moves
 * toward: upward when selling token A, downward when selling token B.
 */
export function maverickTickLimit(
  tokenAIn: boolean,
  span: number = DEFAULT_MAVERICK_QUOTE_TICK_SPAN,
): number {
  if (!Number.isInteger(span) || span <= 0 || span > 2_147_483_647) {
    throw new Error(`Maverick tick span must be a positive int32 value, got ${span}`);
  }
  return tokenAIn ? span : -span;
}

/**
 * True when the quoter could not fill the whole sell (it stopped at the tick
 * limit or returned nothing). Such a quote must be discarded rather than used
 * as if it priced `amountIn`.
 */
export function isMaverickPartialFill(
  amountIn: bigint,
  usedIn: bigint,
  amountOut: bigint,
): boolean {
  return usedIn < amountIn || amountOut <= 0n;
}
