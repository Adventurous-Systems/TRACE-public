import pino from 'pino';

export type Logger = pino.Logger;

export interface LoggedError {
  type: string;
  message: string;
  stack: string;
  [key: string]: unknown;
}

/**
 * Drizzle's error message is the whole query with its values (names, emails,
 * a password hash), and the driver's error repeats some. The log keeps what
 * finds the cause: the code, the table and constraint, where it was thrown.
 */
export function serializeError(error: Error): LoggedError {
  if (!(error instanceof Error) || !error.message.startsWith('Failed query:')) {
    return pino.stdSerializers.err(error) as LoggedError;
  }
  let cause: Error = error;
  while (cause.cause instanceof Error) cause = cause.cause;
  const { code, table_name, constraint_name } = cause as unknown as Record<string, unknown>;
  return {
    type: 'DatabaseError',
    message: 'Database query failed',
    code,
    table: table_name,
    constraint: constraint_name,
    // The first lines of a stack repeat the message.
    stack: (error.stack ?? '')
      .split('\n')
      .filter((line) => /^\s+at /.test(line))
      .join('\n'),
  };
}

export function createLogger(name: string): Logger {
  return pino({
    name,
    level: process.env['LOG_LEVEL'] ?? 'info',
    serializers: { err: serializeError },
    formatters: {
      level(label) {
        return { level: label };
      },
    },
    timestamp: pino.stdTimeFunctions.isoTime,
  });
}

export const logger = createLogger('trace');
