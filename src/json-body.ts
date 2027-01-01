import { json, type NextFunction, type Request, type RequestHandler, type Response } from 'express';
import { USER_BUCKET_PREFIX } from './throttling/throttle-tracker';

/** For a caller without a valid token: every route that takes a larger body refuses them anyway. */
const SMALL_BODY_BYTES = 100 * 1024;

/**
 * Reads a JSON body of up to `limit` bytes once the caller's token has checked out. For anyone else a
 * larger body is dropped unparsed, and the route's own guard answers.
 */
export function jsonBody(
  limit: number,
  caller: (req: Record<string, unknown>) => Promise<string>,
): RequestHandler {
  const full = json({ limit });
  const small = json({ limit: SMALL_BODY_BYTES });
  return (req: Request, res: Response, next: NextFunction) => {
    void caller(req as unknown as Record<string, unknown>).then((id) => {
      if (id.startsWith(USER_BUCKET_PREFIX)) return full(req, res, next);
      small(req, res, (err?: unknown) =>
        next((err as { type?: string } | undefined)?.type === 'entity.too.large' ? undefined : err),
      );
    }, next);
  };
}
