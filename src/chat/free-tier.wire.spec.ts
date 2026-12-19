import { INestApplication } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AuthGuard } from '../auth/auth.guard';
import type { Tier } from '../auth/tier';
import { JOB_STORE } from '../inference-jobs/job-store.port';
import { RoutingService } from '../routing/routing.service';
import { ChatService } from './chat.service';
import { ChatTurnService } from './chat-turn.service';
import { CompletionsController } from './completions.controller';
import { InferenceQueueService } from './inference-queue.service';

/**
 * Free (tier none) on POST /v1/chat/completions and /batch, over real HTTP with
 * the provider faked at fetch. The body is end-to-end encrypted, so the gateway
 * cannot tell one use from another: Free's feature locks live in the app only.
 */
const ROUTING_UP = {
  keyFor: () => 'k',
  isDown: async () => false,
  allDown: async () => false,
  isDownCached: () => false,
  reportFailure: () => undefined,
  unavailableBody: async () => ({}),
};
const BODY = { model: 'm', messages: [{ role: 'user', content: 'ciphertext' }] };

describe('Free tier on POST /v1/chat/completions', () => {
  let app: INestApplication;
  let fetchSpy: jest.SpyInstance;
  let tier: Tier | undefined;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({
          ignoreEnvFile: true,
          isGlobal: true,
          load: [() => ({ NEAR_AI_API_KEY: 'k' })],
        }),
      ],
      controllers: [CompletionsController],
      providers: [
        ChatService,
        ChatTurnService,
        { provide: RoutingService, useValue: ROUTING_UP },
        InferenceQueueService,
        { provide: JOB_STORE, useValue: {} },
      ],
    })
      .overrideGuard(AuthGuard)
      .useValue({
        canActivate: (ctx: { switchToHttp: () => { getRequest: () => any } }) => {
          ctx.switchToHttp().getRequest().user = { id: 'u1', subscriptionIsActive: true, tier };
          return true;
        },
      })
      .compile();
    app = moduleRef.createNestApplication({ logger: false });
    await app.init();
  });

  afterAll(async () => {
    await app?.close();
  });

  beforeEach(() => {
    tier = 'none';
    fetchSpy = jest
      .spyOn(globalThis, 'fetch')
      .mockImplementation(async () => Response.json({ id: 'r1', choices: [] }));
  });

  afterEach(() => jest.restoreAllMocks());

  const post = (lane?: string) => {
    const r = request(app.getHttpServer())
      .post('/v1/chat/completions')
      .set('X-Client-Pub-Key', 'pk')
      .set('X-Encryption-Version', '2');
    return (lane ? r.set('X-Mera-Lane', lane) : r).send(BODY);
  };

  it.each([['scoring'], ['notes'], ['chat'], ['topic'], ['translate'], ['follow'], [undefined]])(
    'lets Free through on lane %s, with no lane header upstream (locks are app-side only)',
    async (lane) => {
      const res = await post(lane);
      expect(res.status).toBe(200);
      const init = fetchSpy.mock.calls[0][1] as { headers: Record<string, string> };
      const sent = Object.fromEntries(
        Object.entries(init.headers).map(([k, v]) => [k.toLowerCase(), v]),
      );
      expect(sent['x-client-pub-key']).toBe('pk');
      expect(sent['x-mera-lane']).toBeUndefined();
    },
  );

  it('lets Free through on /batch', async () => {
    const res = await request(app.getHttpServer())
      .post('/v1/chat/completions/batch')
      .set('X-Mera-Provider', 'near')
      .send({ requests: [BODY] });
    expect(res.status).not.toBe(402);
    expect(fetchSpy).toHaveBeenCalled();
  });
});
