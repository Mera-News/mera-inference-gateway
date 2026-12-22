import { INestApplication } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AttestationController } from '../attestation/attestation.controller';
import { AttestationService } from '../attestation/attestation.service';
import { AuthGuard } from '../auth/auth.guard';
import { ChatService } from '../chat/chat.service';
import { ChatTurnService } from '../chat/chat-turn.service';
import { CompletionsController } from '../chat/completions.controller';
import { InferenceQueueService } from '../chat/inference-queue.service';
import { JOB_STORE } from '../inference-jobs/job-store.port';
import { RoutingController } from './routing.controller';
import { RoutingService } from './routing.service';

const RedisMock = require('ioredis-mock');

const PROFILE = 'redpill/qwen3.8-27b';
const MODEL = 'qwen/qwen3.8-27b';

/** A model in no lane, pinned down: an app that still names it must get a 503, never the
 *  provider's own answer. */
describe('a pinned-down model that is in no lane', () => {
  let app: INestApplication;
  let fetchSpy: jest.SpyInstance;

  beforeAll(async () => {
    jest.spyOn(require('@nestjs/common').Logger.prototype, 'error').mockImplementation(() => {});
    const redis = new RedisMock();
    await redis.flushall();
    const moduleRef = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({
          ignoreEnvFile: true,
          isGlobal: true,
          load: [
            () => ({ NEAR_AI_API_KEY: 'n', REDPILL_API_KEY: 'r', ROUTING_ADMIN_TOKEN: 'tok' }),
          ],
        }),
      ],
      controllers: [RoutingController, CompletionsController, AttestationController],
      providers: [
        {
          provide: RoutingService,
          inject: [ConfigService],
          useFactory: (config: ConfigService) => new RoutingService(config, {} as never, redis),
        },
        AttestationService,
        ChatService,
        ChatTurnService,
        InferenceQueueService,
        { provide: JOB_STORE, useValue: {} },
      ],
    })
      .overrideGuard(AuthGuard)
      .useValue({
        canActivate: (ctx: { switchToHttp: () => { getRequest: () => any } }) => {
          ctx.switchToHttp().getRequest().user = { id: 'u1', subscriptionIsActive: true };
          return true;
        },
      })
      .compile();
    app = moduleRef.createNestApplication({ logger: false });
    await app.init();
    fetchSpy = jest.spyOn(globalThis, 'fetch');
    await request(app.getHttpServer())
      .post('/v1/routing/admin/pin')
      .set('X-Mera-Admin-Token', 'tok')
      .send({ profile: PROFILE, state: 'down' })
      .expect(200);
  });

  afterAll(async () => {
    await app?.close();
    jest.restoreAllMocks();
  });

  it('answers 503 model_unavailable on chat without calling the provider', async () => {
    const res = await request(app.getHttpServer())
      .post('/v1/chat/completions')
      .set('X-Mera-Provider', 'redpill')
      .send({ model: MODEL, messages: [{ role: 'user', content: 'ciphertext' }] })
      .expect(503);
    expect(res.body.error.code).toBe('model_unavailable');
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('answers 503 model_unavailable on the attestation report', async () => {
    const res = await request(app.getHttpServer())
      .get(`/api/attestation/report?model=${encodeURIComponent(MODEL)}`)
      .set('X-Mera-Provider', 'redpill')
      .expect(503);
    expect(res.body.error.code).toBe('model_unavailable');
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});
