# Configuration

[Back to the README](../README.md)

Copy `.env.example` to `.env` and fill in the required values:

```bash
cp .env.example .env
```

| Variable | Required | Default | Description |
|----------|----------|---------|-------------|
| `NEAR_AI_API_KEY` | Yes | none | NEAR AI API key |
| `AUTH_JWKS_URL` | Yes | none | Auth service JWKS endpoint (e.g. `https://auth.example.com/api/auth/jwks`) |
| `AUTH_JWT_ISSUER` | No | `mera-server-auth` | Expected `iss` claim in JWTs |
| `INFERENCE_REDIS_URL` | Yes | none | Redis connection string for BullMQ |
| `INFERENCE_JOBS_REDIS_URL` | Yes | none | Dedicated Redis instance for the job store (NOT the BullMQ one) |
| `INFERENCE_CAPABILITY_SECRET` | Yes | none | HMAC secret for capability tokens (generate with `openssl rand -hex 32`) |
| `EXPO_ACCESS_TOKEN` | No | none | Expo push API token; push notifications silently skipped if unset |
| `PORT` | No | `8080` | Server port |
| `NODE_ENV` | No | `development` | `development` or `production` |
| `CORS_ORIGIN` | No | `http://localhost:8081` | Allowed CORS origin |
| `THROTTLE_TTL` | No | `60` | Rate-limit window in seconds |
| `THROTTLE_LIMIT` | No | `30` | Max requests per window, **per user and per route**. Falls back to per-IP only when the caller sends no usable bearer token. The address is taken from `X-Client-IP` when it holds one address, so a proxy in front should set or remove that header |
| `INFERENCE_MAX_CONCURRENCY` | No | `8` | In-memory concurrency for `/v1/chat/completions/batch`, **per instance** |
| `INFERENCE_MAX_QUEUE_DEPTH` | No | `200` | Max queued+active items before batch returns 503, **per instance**. Keep roughly 25x `INFERENCE_MAX_CONCURRENCY`: the two are bounded together by `UPSTREAM_TIMEOUT_MS`, so raising this alone turns a fast 503 into a slow timeout |
| `INFERENCE_BODY_LIMIT` | No | `6mb` | JSON body size limit. A value above `6mb` is read as `6mb` |
| `UPSTREAM_TIMEOUT_MS` | No | `120000` | NEAR AI request timeout in ms (tolerates a cold model on first request) |
| `LLM_INFERENCE_CONCURRENCY` | No | `8` | BullMQ worker concurrency for `llm-inference` queue, **per instance** (N instances run N x this against NEAR AI) |
| `INFERENCE_JOBS_KEY_PREFIX` | No | `inf:` | Job-store Redis key namespace (`inf:stg:` on staging) |
| `INFERENCE_JOBS_RESULT_TTL_SECONDS` | No | `86400` | TTL for the job hash + results (client re-fetch window) |
| `INFERENCE_JOBS_BODY_TTL_SECONDS` | No | `7200` | TTL for request bodies (only needed while processing) |
| `INFERENCE_MAX_JOB_BYTES` | No | `5242880` | Submit-time payload byte cap (413 on breach) |
| `READ_BUDGET_STARTER_BYTES` | No | none | Starter (and unpaid) daily read budget in decimal bytes per UTC day, must be >= 1000000. All three `READ_BUDGET_*_BYTES` unset: read meter off. Any one set: all three required, starter <= individual <= professional, else boot fails |
| `READ_BUDGET_INDIVIDUAL_BYTES` | No | none | Individual daily read budget in bytes. See `READ_BUDGET_STARTER_BYTES` |
| `READ_BUDGET_PROFESSIONAL_BYTES` | No | none | Professional daily read budget in bytes. See `READ_BUDGET_STARTER_BYTES` |
| `LOG_LEVEL` | No | `debug` (dev) / `warn` (prod) | Pino log level |
| `BULLBOARD_ADMIN_USERNAME` | No | none | Bull Board admin UI username; UI returns 503 if unset |
| `BULLBOARD_ADMIN_PASSWORD` | No | none | Bull Board admin UI password, at least 32 characters; shorter and the UI returns 503 |
| `BRAVE_SEARCH_ENABLED` | No | `false` | Spend gate for `POST /v1/web-search`. Off unless exactly `true`; while off the route answers `503 search-unavailable` and no request leaves the gateway |
| `BRAVE_SEARCH_API_KEY` | No | none | Brave Search subscription token, sent as `X-Subscription-Token`. Server-only: never returned to a client and never logged. Required only when `BRAVE_SEARCH_ENABLED=true` |
| `FACT_CHECK_TOOLS_ENABLED` | No | `false` | Gate for `POST /v1/fact-check-claims`. Off unless exactly `true`; while off the route answers `503 search-unavailable` and no request leaves the gateway |
| `FACT_CHECK_TOOLS_API_KEY` | No | none | Google Fact Check Tools API key, sent as the `key` URL parameter. Server-only: never returned, never logged, and neither is the request URL, which contains it. Required only when `FACT_CHECK_TOOLS_ENABLED=true` |
| `REDPILL_API_KEY` | No | none | RedPill API key. Unset, every RedPill model is marked down |
| `ROUTING_ADMIN_TOKEN` | No | none | Token for `POST /v1/routing/admin/pin`. Unset, the route answers 404 |
| `ROUTING_PROBES_ENABLED` | No | `true` | Model health probes; `false` turns them off |
| `BULLMQ_PREFIX` | No | `bull` | Key namespace for the queues, rate limits and routing table |
| `CHAT_TURN_RESUME_ENABLED` | No | `false` | Chat turns that survive a dropped connection. On only when exactly `true` |
| `CHAT_TURN_DEADLINE_MS` | No | `600000` | Hard limit on one turn |
| `CHAT_TURN_IDLE_TIMEOUT_MS` | No | `120000` | Longest silence from upstream during a turn |
| `CHAT_TURN_MAX_BYTES` | No | `16777216` | Largest reply stored for resuming |
| `CHAT_TURN_TTL_SECONDS` | No | `3600` | How long a turn is kept |
