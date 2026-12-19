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
 * Free (tier none) on sync POST /v1/chat/completions, over real HTTP with the
 * provider faked at fetch. The lane rides in X-Mera-Lane, a plain request
 * header beside the E2EE headers, never inside the encrypted body.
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

  it.each([['scoring'], ['notes'], ['chat'], ['topic'], ['bogus'], [undefined]])(
    'refuses lane %s with 402 plan-required and never calls the provider',
    async (lane) => {
      const res = await post(lane);
      expect(res.status).toBe(402);
      expect(res.body).toEqual({ code: 'plan-required' });
      expect(fetchSpy).not.toHaveBeenCalled();
    },
  );

  it.each([['translate'], ['follow'], ['story_headline']])(
    'lets the free lane %s through, with the E2EE headers relayed and no lane header upstream',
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

  it.each<[Tier | undefined]>([['individual'], ['professional'], ['starter'], [undefined]])(
    'tier %s is not refused on the scoring lane',
    async (t) => {
      tier = t;
      expect((await post('scoring')).status).toBe(200);
    },
  );

  it('refuses /batch for tier none with 402 plan-required and never calls the provider', async () => {
    const res = await request(app.getHttpServer())
      .post('/v1/chat/completions/batch')
      .set('X-Mera-Provider', 'near')
      .send({ requests: [BODY] });
    expect(res.status).toBe(402);
    expect(res.body).toEqual({ code: 'plan-required' });
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});
