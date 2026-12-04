/**
 * Fail-closed helpers.
 *
 * A zap route must never substitute a guessed or stale number for a quote that
 * did not arrive: an unpriced single-sided deposit is how a pool's own price
 * gets taken. These helpers make "no quote" a thrown error at the call site,
 * so the caller can show a retry instead of building a route on a fallback.
 */
export class QuoteUnavailableError extends Error {
  constructor(
    public readonly context: string,
    message = `Could not quote ${context}`,
  ) {
    super(message);
    this.name = "QuoteUnavailableError";
  }
}

/** Returns `value`, or throws when it is null or undefined. */
export function requireQuote<T>(value: T | null | undefined, context: string): T {
  if (value === null || value === undefined) throw new QuoteUnavailableError(context);
  return value;
}

/** Returns `value`, or throws when it is zero or negative. */
export function requirePositiveQuote(value: bigint | null | undefined, context: string): bigint {
  if (value === null || value === undefined || value <= 0n) {
    throw new QuoteUnavailableError(context);
  }
  return value;
}
