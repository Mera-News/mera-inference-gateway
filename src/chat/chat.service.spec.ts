import { Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { RoutingService } from '../routing/routing.service';
import { UPSTREAM_BASE_URL } from '../constants';
import { ChatService, DeadlineElapsedError, ModelUnavailableError } from './chat.service';

function makeConfig(values: Record<string, unknown>): ConfigService {
  return {
    get: <T>(key: string, fallback?: T): T => (values[key] as T) ?? (fallback as T),
  } as unknown as ConfigService;
}

const routing = {
  keyFor: jest.fn(() => 'redpill-key'),
  isDownCached: jest.fn(() => false),
  reportFailure: jest.fn(),
} as unknown as RoutingService;

describe('ChatService', () => {
  const originalFetch = global.fetch;
  let fetchMock: jest.Mock;

  beforeEach(() => {
    fetchMock = jest.fn();
    global.fetch = fetchMock;
  });

  afterEach(() => {
    global.fetch = originalFetch;
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  it('throws at construction when NEAR_AI_API_KEY is missing', () => {
    expect(() => new ChatService(makeConfig({}), routing)).toThrow(/NEAR_AI_API_KEY/);
  });

  it('defaults UPSTREAM_TIMEOUT_MS to 120_000 (tolerates a cold NEAR model)', () => {
    const config = makeConfig({ NEAR_AI_API_KEY: 'k' });
    const getSpy = jest.spyOn(config, 'get');
    // Construction reads UPSTREAM_TIMEOUT_MS with the fallback baked in.
    new ChatService(config, routing);
    expect(getSpy).toHaveBeenCalledWith('UPSTREAM_TIMEOUT_MS', 120_000);
  });

  it('proxies the request upstream with the bearer key and returns the response', async () => {
    const upstreamResponse = { status: 200, ok: true } as Response;
    fetchMock.mockResolvedValue(upstreamResponse);

    const svc = new ChatService(makeConfig({ NEAR_AI_API_KEY: 'secret-key' }), routing);
    const body = { model: 'm', messages: [] };
    const extraHeaders = { 'X-Encryption-Version': 'v2' };

    const res = await svc.proxyChat(body, extraHeaders);

    expect(res).toBe(upstreamResponse);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe(`${UPSTREAM_BASE_URL}/chat/completions`);
    expect(init.method).toBe('POST');
    const headers = init.headers as Record<string, string>;
    expect(headers.Authorization).toBe('Bearer secret-key');
    expect(headers['Content-Type']).toBe('application/json');
    expect(headers['X-Encryption-Version']).toBe('v2');
    // The one thing added: the ceiling on the answer length.
    expect(init.body).toBe(JSON.stringify({ ...body, max_tokens: 16384 }));
    expect(init.signal).toBeDefined();
  });

  it('rethrows on an AbortError (timeout) path', async () => {
    const abortErr = Object.assign(new Error('aborted'), {
      name: 'AbortError',
    });
    fetchMock.mockRejectedValue(abortErr);

    const svc = new ChatService(makeConfig({ NEAR_AI_API_KEY: 'k' }), routing);
    await expect(svc.proxyChat({})).rejects.toBe(abortErr);
  });

  it('aborts the request when the upstream timeout elapses', async () => {
    jest.useFakeTimers();
    let capturedSignal: AbortSignal | undefined;
    fetchMock.mockImplementation((_url: string, init: RequestInit) => {
      capturedSignal = init.signal as AbortSignal;
      // Never resolves on its own — only the abort timer should fire.
      return new Promise<Response>((_resolve, reject) => {
        capturedSignal?.addEventListener('abort', () =>
          reject(Object.assign(new Error('aborted'), { name: 'AbortError' })),
        );
      });
    });

    const svc = new ChatService(
      makeConfig({ NEAR_AI_API_KEY: 'k', UPSTREAM_TIMEOUT_MS: 50 }),
      routing,
    );
    const promise = svc.proxyChat({});
    const assertion = expect(promise).rejects.toMatchObject({
      name: 'AbortError',
    });
    jest.advanceTimersByTime(50);
    await assertion;
    expect(capturedSignal?.aborted).toBe(true);
  });

  it('rethrows a generic upstream fetch failure', async () => {
    const err = new Error('ECONNREFUSED');
    fetchMock.mockRejectedValue(err);
    const svc = new ChatService(makeConfig({ NEAR_AI_API_KEY: 'k' }), routing);
    await expect(svc.proxyChat({})).rejects.toBe(err);
  });

  // -------------------------------------------------------------------------
  // C.1 — the deadline is stamped at request entry and covers queue wait
  // -------------------------------------------------------------------------

  it('fails immediately, without an upstream fetch, when the deadline elapsed while queued', async () => {
    const errorSpy = jest.spyOn(Logger.prototype, 'error').mockImplementation();
    const svc = new ChatService(makeConfig({ NEAR_AI_API_KEY: 'k' }), routing);

    await expect(
      svc.proxyChat({ model: 'm' }, undefined, {
        deadlineAt: Date.now() - 1_000,
        userId: 'user-9',
      }),
    ).rejects.toBeInstanceOf(DeadlineElapsedError);

    expect(fetchMock).not.toHaveBeenCalled();
    expect(errorSpy).toHaveBeenCalledWith(expect.stringContaining('deadline elapsed in queue'));
  });

  it('bounds the upstream timer by the REMAINING deadline, not the full budget', async () => {
    jest.useFakeTimers();
    let capturedSignal: AbortSignal | undefined;
    fetchMock.mockImplementation((_url: string, init: RequestInit) => {
      capturedSignal = init.signal as AbortSignal;
      return new Promise<Response>(() => {}); // never settles on its own
    });

    const svc = new ChatService(
      makeConfig({ NEAR_AI_API_KEY: 'k', UPSTREAM_TIMEOUT_MS: 1_000 }),
      routing,
    );
    // 900ms of the 1000ms budget was already spent waiting for a queue slot.
    void svc.proxyChat({}, undefined, { deadlineAt: Date.now() + 100 }).catch(() => undefined);

    jest.advanceTimersByTime(99);
    expect(capturedSignal?.aborted).toBe(false);
    jest.advanceTimersByTime(2);
    expect(capturedSignal?.aborted).toBe(true);
  });

  it('does not start a fetch when the client signal is already aborted', async () => {
    jest.spyOn(Logger.prototype, 'warn').mockImplementation();
    const svc = new ChatService(makeConfig({ NEAR_AI_API_KEY: 'k' }), routing);
    const aborted = AbortSignal.abort();

    await expect(
      svc.proxyChat({ model: 'm' }, undefined, { signal: aborted }),
    ).rejects.toBeInstanceOf(DeadlineElapsedError);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  // -------------------------------------------------------------------------
  // C.2 — an external (client-disconnect) signal aborts the upstream fetch
  // -------------------------------------------------------------------------

  it('aborts the upstream fetch when the external client signal fires', async () => {
    jest.spyOn(Logger.prototype, 'warn').mockImplementation();
    let capturedSignal: AbortSignal | undefined;
    fetchMock.mockImplementation((_url: string, init: RequestInit) => {
      capturedSignal = init.signal as AbortSignal;
      return new Promise<Response>((_resolve, reject) => {
        capturedSignal?.addEventListener('abort', () =>
          reject(Object.assign(new Error('aborted'), { name: 'AbortError' })),
        );
      });
    });

    const svc = new ChatService(makeConfig({ NEAR_AI_API_KEY: 'k' }), routing);
    const external = new AbortController();
    const promise = svc.proxyChat({}, undefined, { signal: external.signal });
    const assertion = expect(promise).rejects.toMatchObject({ name: 'AbortError' });

    external.abort();
    await assertion;
    expect(capturedSignal?.aborted).toBe(true);
  });

  // -------------------------------------------------------------------------
  // C.3 — attribution in the timeout log
  // -------------------------------------------------------------------------

  it('names the model and user in the upstream-timeout log line', async () => {
    jest.useFakeTimers();
    const errorSpy = jest.spyOn(Logger.prototype, 'error').mockImplementation();
    fetchMock.mockImplementation((_url: string, init: RequestInit) => {
      const signal = init.signal as AbortSignal;
      return new Promise<Response>((_resolve, reject) => {
        signal.addEventListener('abort', () =>
          reject(Object.assign(new Error('aborted'), { name: 'AbortError' })),
        );
      });
    });

    const svc = new ChatService(
      makeConfig({ NEAR_AI_API_KEY: 'k', UPSTREAM_TIMEOUT_MS: 50 }),
      routing,
    );
    const promise = svc.proxyChat({ model: 'Qwen/Qwen3.6-35B-A3B-FP8' }, undefined, {
      userId: 'user-42',
    });
    const assertion = expect(promise).rejects.toMatchObject({ name: 'AbortError' });
    jest.advanceTimersByTime(50);
    await assertion;

    const line = errorSpy.mock.calls.map((c) => String(c[0])).find((c) => c.includes('timed out'))!;
    expect(line).toContain('upstream request timed out after');
    expect(line).toContain('model=Qwen/Qwen3.6-35B-A3B-FP8');
    expect(line).toContain('user=user-42');
  });

  it('logs model=default user=unknown when neither is supplied', async () => {
    jest.useFakeTimers();
    const errorSpy = jest.spyOn(Logger.prototype, 'error').mockImplementation();
    fetchMock.mockImplementation((_url: string, init: RequestInit) => {
      const signal = init.signal as AbortSignal;
      return new Promise<Response>((_resolve, reject) => {
        signal.addEventListener('abort', () =>
          reject(Object.assign(new Error('aborted'), { name: 'AbortError' })),
        );
      });
    });

    const svc = new ChatService(
      makeConfig({ NEAR_AI_API_KEY: 'k', UPSTREAM_TIMEOUT_MS: 10 }),
      routing,
    );
    const promise = svc.proxyChat({});
    const assertion = expect(promise).rejects.toMatchObject({ name: 'AbortError' });
    jest.advanceTimersByTime(10);
    await assertion;

    const line = errorSpy.mock.calls.map((c) => String(c[0])).find((c) => c.includes('timed out'))!;
    expect(line).toContain('model=default');
    expect(line).toContain('user=unknown');
  });

  it('returns a non-2xx upstream response without throwing (caller handles it)', async () => {
    const upstreamResponse = { status: 500, ok: false } as Response;
    fetchMock.mockResolvedValue(upstreamResponse);
    const svc = new ChatService(makeConfig({ NEAR_AI_API_KEY: 'k' }), routing);
    const res = await svc.proxyChat({});
    expect(res).toBe(upstreamResponse);
  });

  describe('providers and routing', () => {
    const config = { NEAR_AI_API_KEY: 'near-key', REDPILL_API_KEY: 'rp-key' };
    const upstream = { status: 200, ok: true } as Response;

    it('sends redpill requests to the redpill base URL with the redpill key', async () => {
      fetchMock.mockResolvedValue(upstream);
      const svc = new ChatService(makeConfig({ ...config }), {
        keyFor: () => 'rp-key',
        isDownCached: () => false,
        reportFailure: jest.fn(),
      } as unknown as RoutingService);
      await svc.proxyChat({ model: 'qwen/qwen3.8-27b' }, undefined, { provider: 'redpill' });
      const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
      expect(url).toBe('https://tee.redpill.ai/v1/chat/completions');
      expect((init.headers as Record<string, string>).Authorization).toBe('Bearer rp-key');
    });

    it('defaults to near with the near key', async () => {
      fetchMock.mockResolvedValue(upstream);
      const svc = new ChatService(makeConfig({ ...config }), routing);
      await svc.proxyChat({ model: 'm' });
      const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
      expect(url).toBe(`${UPSTREAM_BASE_URL}/chat/completions`);
      expect((init.headers as Record<string, string>).Authorization).toBe('Bearer near-key');
    });

    it('refuses without a fetch when the model is marked down', async () => {
      const svc = new ChatService(makeConfig({ ...config }), {
        keyFor: () => 'k',
        isDownCached: () => true,
        reportFailure: jest.fn(),
      } as unknown as RoutingService);
      await expect(svc.proxyChat({ model: 'm' })).rejects.toBeInstanceOf(ModelUnavailableError);
      expect(fetchMock).not.toHaveBeenCalled();
    });

    it('refuses a provider with no key instead of crashing', async () => {
      const svc = new ChatService(makeConfig({ ...config }), {
        keyFor: () => '',
        isDownCached: () => false,
        reportFailure: jest.fn(),
      } as unknown as RoutingService);
      await expect(
        svc.proxyChat({ model: 'm' }, undefined, { provider: 'redpill' }),
      ).rejects.toBeInstanceOf(ModelUnavailableError);
    });

    it('reports a 5xx, a thrown fetch and an empty body as passive failures, not a 4xx', async () => {
      jest.spyOn(Logger.prototype, 'error').mockImplementation();
      const reportFailure = jest.fn();
      const svc = new ChatService(makeConfig({ ...config }), {
        keyFor: () => 'k',
        isDownCached: () => false,
        reportFailure,
      } as unknown as RoutingService);
      fetchMock.mockResolvedValueOnce({ status: 429, ok: false });
      await svc.proxyChat({ model: 'm' });
      expect(reportFailure).not.toHaveBeenCalled();
      fetchMock.mockResolvedValueOnce({ status: 503, ok: false });
      await svc.proxyChat({ model: 'm' });
      expect(reportFailure).toHaveBeenCalledWith('near', 'm');
      fetchMock.mockRejectedValueOnce(new Error('ECONNRESET'));
      await expect(svc.proxyChat({ model: 'm' })).rejects.toThrow('ECONNRESET');
      expect(reportFailure).toHaveBeenCalledTimes(2);
      svc.reportEmpty('near', { model: 'm' });
      expect(reportFailure).toHaveBeenCalledTimes(3);
    });
  });
});
