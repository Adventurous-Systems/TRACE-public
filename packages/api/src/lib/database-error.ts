/**
 * The SQLSTATE of a PostgreSQL error, or null if this is not one.
 *
 * Drizzle wraps the driver's error, and its own message carries the whole
 * query with its parameters: never show or store that message. This looks
 * through the wrapping for the code, which is safe to use.
 */
export function databaseErrorCode(error: unknown): string | null {
  let current: unknown = error;
  for (let depth = 0; depth < 5 && current instanceof Error; depth += 1) {
    if (current.name === 'PostgresError') {
      const { code } = current as Error & { code?: unknown };
      return typeof code === 'string' ? code : null;
    }
    current = current.cause;
  }
  return null;
}

/**
 * What may be stored or shown about a failure: never a query or its values, nor
 * the address of a node or fee payer, which can carry an access token.
 */
export function failureReasonOf(error: unknown): string {
  if (isDatabaseError(error)) return `Database error ${databaseErrorCode(error) ?? ''}`.trim();
  const message = error instanceof Error ? error.message : String(error);
  return message.replace(/\b(?:https?|wss?):\/\/[^\s"'<>]+/gi, '[address]');
}

/** Drizzle's wrapper, whatever caused it (a refused connection has no SQLSTATE). */
export function isDatabaseError(error: unknown): boolean {
  return (
    databaseErrorCode(error) !== null ||
    (error instanceof Error && error.message.startsWith('Failed query:'))
  );
}
