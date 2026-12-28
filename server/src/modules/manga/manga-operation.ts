import { HttpException, type Logger } from '@nestjs/common';
import { sanitizeLogValue } from '../../common/utils/log-sanitize.utils';

export async function mangaOperation<T>(
  logger: Logger,
  event: string,
  fields: string,
  work: () => Promise<T>,
  outcome: (result: T) => string,
): Promise<T> {
  const start = Date.now();
  logger.log(`[${event}] [start] ${fields} - started`);
  try {
    const result = await work();
    logger.log(`[${event}] [end] ${fields} durationMs=${Date.now() - start} ${outcome(result)} - completed`);
    return result;
  } catch (err) {
    // A database error can contain the full query and its bound credentials.
    const reason = err instanceof HttpException ? err.message : 'operation failed';
    logger.warn(
      `[${event}] [fail] ${fields} durationMs=${Date.now() - start} errorClass=${err instanceof Error ? err.name : 'Unknown'} error="${sanitizeLogValue(reason)}" - failed`,
    );
    throw err;
  }
}
