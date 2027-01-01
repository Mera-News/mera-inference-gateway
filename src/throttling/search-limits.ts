import { Injectable, type CanActivate, type ExecutionContext } from '@nestjs/common';
import { InjectThrottlerStorage, type ThrottlerStorage } from '@nestjs/throttler';
import { createHash } from 'node:crypto';
import type { AuthenticatedRequest } from '../auth/auth.guard';
import { searchUnavailable } from '../search-unavailable';
import { MAX_BATCH_QUERIES } from '../web-search/web-search.service';

/** Per account, for each search route. Room for a few checks in a row: on a 429 the app pauses its
 *  other calls too. */
export const SEARCHES_PER_MINUTE = { default: { limit: 30, ttl: 60_000 } };

/** Upstream searches one account may cause in 24 hours, both routes together. */
export const SEARCHES_PER_DAY = 300;
const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Counts on the shared rate-limit store, so a Redis outage counts per instance instead of refusing
 * searches. Runs after AuthGuard. The key holds a hash of the account id and nothing else.
 */
@Injectable()
export class SearchDailyLimitGuard implements CanActivate {
  constructor(@InjectThrottlerStorage() private readonly storage: ThrottlerStorage) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest<AuthenticatedRequest>();
    const queries = (req.body as { queries?: unknown } | undefined)?.queries;
    const searches = Array.isArray(queries)
      ? Math.max(1, Math.min(queries.length, MAX_BATCH_QUERIES))
      : 1;
    const key = `search-day:${createHash('sha256').update(req.user.id).digest('hex')}`;
    let blocked = false;
    for (let i = 0; i < searches; i++) {
      blocked = (await this.storage.increment(key, DAY_MS, SEARCHES_PER_DAY, DAY_MS, 'search-day'))
        .isBlocked;
    }
    // 503, not 429: an app pauses all its gateway calls on a 429.
    if (blocked) throw searchUnavailable('daily-limit', 'Daily search limit reached');
    return true;
  }
}
