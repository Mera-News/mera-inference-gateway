import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

/** Items one account may have running or waiting on an instance: two full batches. */
export const MAX_ITEMS_PER_OWNER = 50;

@Injectable()
export class InferenceQueueService {
  private readonly logger = new Logger(InferenceQueueService.name);
  private readonly maxConcurrency: number;
  private readonly maxDepth: number;
  private active = 0;
  private readonly waiters: Array<() => void> = [];

  constructor(config: ConfigService) {
    // Cap simultaneous upstream inference calls (default 8) to stay within
    // NEAR AI rate limits; excess requests wait rather than fan out.
    this.maxConcurrency = config.get<number>('INFERENCE_MAX_CONCURRENCY', 8);
    // Reject (vs. queue indefinitely) once active + waiting exceeds 200, so a
    // backlog sheds load instead of exhausting memory.
    // Left at 200 deliberately: items now carry a deadline stamped at request
    // entry (see ChatService.createDeadline), so a deep queue drains itself —
    // anything that waited past the budget fails without an upstream call
    // instead of accumulating. Re-tune with production data, not blind.
    this.maxDepth = config.get<number>('INFERENCE_MAX_QUEUE_DEPTH', 200);
    this.logger.log(
      `InferenceQueue ready maxConcurrency=${this.maxConcurrency} maxDepth=${this.maxDepth}`,
    );
  }

  private readonly owned = new Map<string, number>();

  canAccept(incoming: number, owner = ''): boolean {
    if ((this.owned.get(owner) ?? 0) + incoming > MAX_ITEMS_PER_OWNER) return false;
    return this.active + this.waiters.length + incoming <= this.maxDepth;
  }

  async run<T>(task: () => Promise<T>, owner = ''): Promise<T> {
    if (owner) this.owned.set(owner, (this.owned.get(owner) ?? 0) + 1);
    if (this.active >= this.maxConcurrency) {
      await new Promise<void>((resolve) => this.waiters.push(resolve));
    }
    this.active++;
    try {
      return await task();
    } finally {
      this.active--;
      this.waiters.shift()?.();
      const left = (this.owned.get(owner) ?? 0) - 1;
      if (left > 0) this.owned.set(owner, left);
      else this.owned.delete(owner);
    }
  }

  snapshot(): { active: number; waiting: number } {
    return { active: this.active, waiting: this.waiters.length };
  }
}
