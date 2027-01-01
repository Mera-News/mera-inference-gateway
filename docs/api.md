# API

[Back to the README](../README.md)

## The two exceptions: `POST /v1/web-search` and `POST /v1/fact-check-claims`

The inference routes pass message content through without decrypting it (see [what passes through](../README.md#what-passes-through)). The two lookup routes are different: they receive plain text. They share one posture, described here once.

- **They receive the query in plaintext.** A third-party index (Brave for web search, Google's Fact Check Tools API for ClaimReview) has to be queried with the actual terms; there is no way to search with ciphertext. That is a deliberate trade-off, on separate routes, with a separate posture.
- **They are opt-in and off by default.** `BRAVE_SEARCH_ENABLED` and `FACT_CHECK_TOOLS_ENABLED` default to `false`; while a gate is off, no request leaves the gateway for that route.
- **What is sent upstream: the query text and nothing else.** No user id, no session or bearer token, no user facts, no feed, no chat history, no conversation context. The outbound request carries exactly the search string, a result count, the caller's optional language/age filters, and the server-side API key.
- **What the gateway keeps: nothing.** The query text is never logged (not at debug, not truncated) and never stored, and no log line associates a user with a search. The API keys are server-only and are never logged or returned. Fact Check Tools takes its key as a URL parameter, so that route never logs a request URL either.
- **Everything else is unchanged.** No message content, encrypted or otherwise, is read on any route.

### Disabled is not empty

Both routes obey one rule: **no configuration state may produce a response a caller can mistake for "we searched and found nothing."**

| Response | Means |
|---|---|
| `200` with a populated list | We searched. Hits. |
| `200` with `[]` | **We searched**, and the index had nothing. A real answer. |
| `503` + `{"code": "search-unavailable"}` | **We did not search.** Gate off, key missing, key rejected, or upstream throttled. |

`/v1/web-search` used to return `{"results": []}` when its own gate was off, which is byte-identical to a real zero-hit search. Anything built on that, a fact-checker especially, would report a fabricated all-clear from a missing env var. The 503 carries a stable `code` plus a coarse `reason` (`disabled`, `not-configured`, `upstream-rejected-key`, `upstream-rate-limited`, `daily-limit`, and per-entry only, `upstream-failed`); the reason never contains the query, the key, or a user id.

## API Endpoints

### Limits on every inference route

- `model` must be a model the gateway lists (`src/routing/profiles.ts`). Any other gets the `503` `model_unavailable` answer, or that error on its batch or job item.
- `max_tokens` and `max_completion_tokens` are capped at 16384 (512 on jobs), `max_tokens` is set when a request names neither, and `n` is removed.
- A request body is at most 6 MB, JSON only. Without a valid token it is at most 100 KB, and a larger one is answered `401`.

### `POST /v1/chat/completions`

Streaming chat completions (Server-Sent Events). Accepts an OpenAI-compatible request body with E2EE-encrypted message content.

**Headers:**
- `Authorization: Bearer <jwt-token>` (required)

**Request body:** Standard [OpenAI chat completions format](https://platform.openai.com/docs/api-reference/chat/create)

**Response:** Server-Sent Events stream

#### E2EE mode

The gateway forwards the E2EE headers verbatim to NEAR AI and relays NEAR AI's E2EE response headers back to the client. E2EE does **not** change the response mode: the mode follows the request's own `stream` flag, and any 2xx body is piped straight through, SSE or JSON alike. With `stream: true` each streamed `delta.content` is its own self-contained E2EE envelope, independently decryptable by the client.

**E2EE headers (all forwarded to NEAR AI):**

| Header | Description |
|--------|-------------|
| `X-Signing-Algo` | `ecdsa` or `ed25519` |
| `X-Client-Pub-Key` | Client ephemeral public key (hex) |
| `X-Model-Pub-Key` | Model public key from attestation (hex) |
| `X-Encryption-Version` | NEAR AI E2EE protocol version (e.g. `2`) |
| `X-E2EE-Version`, `X-E2EE-Nonce`, `X-E2EE-Timestamp` | RedPill E2EE v2, sent per request |

**Response:** follows the request's `stream` flag: SSE with encrypted `choices[*].delta.content` when `stream: true`, otherwise JSON with encrypted `choices[*].message.content`

---

### `POST /v1/chat/completions/batch`

Synchronous batch inference. Accepts an array of OpenAI-compatible request bodies and returns all results in a single JSON response.

**Headers:**
- `Authorization: Bearer <jwt-token>` (required)
- E2EE headers (same set as above, optional, applied to every item in the batch)

**Request body:**
```json
{
  "requests": [ /* array of OpenAI chat.completions request bodies */ ]
}
```

**Response:** `{ "results": [ { "index": 0, "response": { ... } }, ... ] }`

**Limits:** at most 25 items in one request (`400` above). One account can have 50 items running or waiting on an instance.

**Backpressure:** Returns `503` when the in-memory inference queue is full (`INFERENCE_MAX_CONCURRENCY` + `INFERENCE_MAX_QUEUE_DEPTH` exceeded) or the account's own limit is reached. Retry with exponential back-off.

---

### `POST /v1/inference/jobs`

Submit an async inference job. The job is persisted to a dedicated Redis instance (every key TTL'd) and processed in the background via BullMQ workers. Returns `202 Accepted` immediately.

**Headers:**
- `Authorization: Bearer <jwt-token>` (required)

**Request body:**

| Field | Type | Required | Description |
|-------|------|----------|-------------|
| `expoPushToken` | string | No | Expo push token. When given, a silent notification is sent when the job completes; without it, poll for results |
| `requests` | `InferenceRequestDto[]` | Yes | 1–100 inference requests |
| `requests[].id` | string | Yes | Client-assigned correlation ID |
| `requests[].body` | object | Yes | OpenAI chat.completions request body (E2EE content untouched) |
| `e2eeSession` | object | No | E2EE headers shared across every request in the job |
| `e2eeSession["X-Signing-Algo"]` | string | No | |
| `e2eeSession["X-Client-Pub-Key"]` | string | No | |
| `e2eeSession["X-Model-Pub-Key"]` | string | No | |
| `e2eeSession["X-Encryption-Version"]` | string | No | |
| `sharedSystem` | string | No | E2EE-encrypted system message prepended to every request's `messages[]`; max 64 KB. Avoids repeating identical ciphertext per request. |

**Response `202`:**
```json
{
  "requestId": "<24-hex-random-id>",
  "capabilityToken": "<signed-token>"
}
```

The `capabilityToken` is a signed token (HMAC, via `INFERENCE_CAPABILITY_SECRET`) bound to `requestId`. It carries scopes `results:read` and `jobs:submit-followup` and expires after 2 hours. A token issued to a follow-up submit ends when the token that made it ends. Use it instead of the user JWT to poll results or submit follow-up jobs. The jobs routes check its scope and `requestId`. The other guarded routes (chat, batch, attestation, web search, fact check) accept it too, as a signed-in user, until it expires.

---

### `GET /v1/inference/jobs/:requestId/results`

Poll for async job results.

**Headers:**
- `Authorization: Bearer <capability-token>` (capability token from submit, recommended) or `Bearer <jwt-token>`

**Path params:** `requestId`: the 24-hex random ID returned at submit time.

**Response (pending):** `{ "pending": true }`

**Response (completed):**
```json
{
  "requestId": "...",
  "results": [
    { "id": "<request-id>", "ok": true, "response": { /* upstream json */ } },
    { "id": "<request-id>", "ok": false, "error": "upstream 500" }
  ]
}
```

Results are retained for ~24 hours via a Redis key TTL, then automatically deleted.

---

### `POST /v1/web-search`

Authenticated proxy for Brave Search. Feeds the chat model's context, which is why it lives on the inference gateway rather than on the news API. **Plaintext route**, see [the two exceptions](#the-two-exceptions-post-v1web-search-and-post-v1fact-check-claims).

**Headers:**
- `Authorization: Bearer <jwt-token>` (required; capability tokens also accepted)

**Request body, exactly one of two shapes:**
```json
{ "query": "search terms" }
```
```json
{ "queries": ["first thing", "second thing", "third thing"] }
```

A body carrying both, or neither, is a `400`. At most 4 queries per request.

**Response `200`, single query:**
```json
{
  "results": [
    { "title": "…", "url": "https://…", "snippet": "…" }
  ]
}
```

**Response `200`, multiple queries**, one entry per query, in request order:
```json
{
  "searches": [
    { "query": "first thing",  "results": [ { "title": "…", "url": "https://…", "snippet": "…" } ] },
    { "query": "second thing", "results": [] },
    { "query": "third thing",  "code": "search-unavailable", "reason": "upstream-rate-limited" }
  ]
}
```

The queries are issued to Brave **concurrently**, which is the whole reason this shape exists: the app funnels every gateway call through a shared FIFO that grants one caller every 3 seconds, so several searches sent from the device cost several multiples of that in waiting. Batching removes the waiting, not the cost: 4 queries are still 4 billed Brave requests.

An entry carries **either** `results` **or** `code`, never both, and that split is the multi-query form of "disabled is not empty": `results: []` means we asked and the index had nothing, while `code` means we never looked at that query. A whole-request `503` is still reserved for the states that doom every query alike: gate off, key unset, key rejected. A timeout or a throttle on one query is reported on that entry, and the queries that succeeded are still returned.

At most 10 results per query. Every state in which the gateway did **not** reach Brave is a `503` or a per-entry `code`, see [Disabled is not empty](#disabled-is-not-empty).

**Limits:** 30 requests a minute per account on this route and on `/v1/fact-check-claims` (`429` above), and 300 searches a day per account across both, counted per query (`503` `search-unavailable`, reason `daily-limit`, above).

| Status | When |
|--------|------|
| `200` | Success, including a genuine zero-hit search and a batch with some entries unavailable |
| `400` | Trimmed query shorter than 2 or longer than 200 characters; neither or both of `query`/`queries` given; `queries` empty or longer than 4 |
| `401` | Missing or invalid bearer token |
| `429` | Per-user throttle (`THROTTLE_LIMIT` / `THROTTLE_TTL`), counted per route and shared across instances; unauthenticated callers are counted per IP |
| `502` | Brave unreachable or returned an unexpected non-2xx |
| `503` | `{"code":"search-unavailable"}`: gate off, key unset, key rejected by Brave (401/403), or Brave throttled us (429). **No search happened.** |

---

### `POST /v1/fact-check-claims`

Authenticated proxy for Google's [Fact Check Tools API](https://developers.google.com/fact-check/tools/api/reference/rest/v1alpha1/claims/search) (`claims:search`), which serves the ClaimReview structured data IFCN signatories publish. **Plaintext route**, with the same posture as web search above.

It exists so "which organisation checked this claim" is a *structured lookup* rather than a model's inference: an organisation returned from this index cannot be hallucinated, and `textualRating` is already the publisher's own verdict wording.

**Headers:**
- `Authorization: Bearer <jwt-token>` (required; capability tokens also accepted)

**Request body** (`languageCode` and `maxAgeDays` optional):
```json
{ "query": "the claim text", "languageCode": "en", "maxAgeDays": 365 }
```

**Response `200`:** the upstream `claims[].claimReview[]` nesting flattened, each entry carrying its parent claim's context. Field names are Google's; mapping them to a UI shape is the client's job.
```json
{
  "claimReviews": [
    {
      "claim": "…", "claimant": "…", "claimDate": "…",
      "publisher": { "name": "PolitiFact", "site": "politifact.com" },
      "url": "https://…", "title": "…", "reviewDate": "…",
      "textualRating": "Pants on Fire", "languageCode": "en"
    }
  ]
}
```

At most 20 flattened reviews (`pageSize=10` upstream; one claim can carry several reviews). **An empty list behind a `200` is a real, publishable answer**: no IFCN signatory has published on this claim. That is the *normal* outcome for most news (measured coverage on this corpus is roughly 4%) and it must never be rendered as a failure.

Omitting `languageCode` is a deliberate, valid request, not a degraded one: the corpus skews heavily English, so a locale-scoped miss is worth retrying unfiltered before concluding nobody has published.

| Status | When |
|--------|------|
| `200` | Success, including the honest empty |
| `400` | Trimmed query shorter than 2 or longer than 300 characters, malformed `languageCode`, or `maxAgeDays` outside 1–3650 |
| `401` | Missing or invalid bearer token |
| `429` | Per-user throttle (`THROTTLE_LIMIT` / `THROTTLE_TTL`), counted per route and shared across instances; unauthenticated callers are counted per IP |
| `502` | Upstream unreachable or returned an unexpected non-2xx |
| `503` | `{"code":"search-unavailable"}`: gate off, key unset, key rejected (401/403), or upstream throttled (429). **No lookup happened**, and it is not evidence that nobody checked the claim. |

Google does not document a quota for this API. Check it in the Cloud console before depending on it at volume.

---

### `GET /api/attestation/compose-file`

Relays one file of NEAR's public `nearai/cvm-compose-files` repo at an exact commit, for the app's verify tap. Query: `commit` (40 lowercase hex) and `file` (`prod/<name>.yaml`). Returns the bytes as `text/plain`; the app checks them against the hash in NEAR's attested action log. 400 on an invalid query, 502 when the file can't be fetched, 503 at the per-instance cap.

### `GET /api/attestation/report`

Proxies the NEAR AI TEE attestation report. Use this to retrieve the model's current signing public key before encrypting a message.

**Headers:**
- `Authorization: Bearer <jwt-token>` (required)

**Query parameters:** Forwarded verbatim to NEAR AI (e.g. `model`, `nonce`, `signing_address`).

**Response:** With a `nonce`, the full NEAR AI attestation report JSON, including `signing_public_key`, `signing_address`, `signing_algo`, `intel_quote` and `nvidia_payload`. When that nonce is non-empty and NVIDIA answers in time, `model_attestations[0]` also carries `nvidia_attestation`: `{ tokens, keys }`, NVIDIA's signed verdict and the keys that signed it. The gateway relays these and never judges them, and the field is absent on any NVIDIA failure. Without a `nonce`, the report is cut down to the signing fields and the model's Intel quote.

The gateway relays attestation and never judges it. No request is refused because an attestation is missing or fails. The only effect on routing: a model whose attestation endpoint fails two probes in a row is marked down until three pass. A report fetched without a nonce is cached for 10 minutes and shared by all callers. RedPill's report is one key set for all its models.

The Mera News app does the checking. Before it uses a key, it checks that Intel's signed quote chains to a pinned Intel root and commits that exact key. If not, the key is refused and nothing is encrypted to it or sent. The app does not check freshness on normal calls (it sends a nonce only from its Verify attestation screen), Intel's platform patch level or the enclave identity, the enclave's software against published values, or that the GPUs belong to the enclave.

---

### `GET /health`

Health check. Returns `{ "status": "ok" }`, or `503` when the job store Redis cannot be reached. Not authenticated.

---

### `GET /queues`

Bull Board admin UI for monitoring BullMQ queues. Protected by HTTP basic auth (`BULLBOARD_ADMIN_USERNAME` / `BULLBOARD_ADMIN_PASSWORD`). Returns `503` if credentials are not configured, or if the password is shorter than 32 characters.

---

## Async Job Architecture

```
POST /v1/inference/jobs
  |
  +-- create job (dedicated Redis, every key TTL'd, job hash 24h)
  |
  +-- BullMQ Flow (FlowService)
        |
        +-- llm-inference (child ×N)   <-- one BullMQ job per request
        |      proxyChat() → append result (idempotent, Lua HSETNX)
        |
        +-- finalize-job (parent, fires after all children)
        |      marks doc status = 'completed'
        |
        +-- notify-user
               sends silent Expo push notification
```

Three BullMQ queues: `llm-inference`, `finalize-job`, `notify-user`. Workers run with configurable concurrency (`LLM_INFERENCE_CONCURRENCY`). All queues retry with exponential back-off (3 attempts, 2 s base). Completed jobs are removed after 1 h; failed jobs after 24 h.

## Providers, routing and chat turns

### `X-Mera-Provider`

`near` or `redpill`, on chat (also batch and jobs) and on the attestation report. Absent means `near`. An unknown value is a `400`. A model that health probes have marked down, or a provider with no API key, answers `503`.

### `GET /v1/routing`

The model ranking per task, with the models that are down left to the back. Not authenticated: it holds no user data.

### `POST /v1/routing/admin/pin`

Marks one model up or down, or returns it to automatic. Body `{ "profile": "...", "state": "up" | "down" | "auto" }`, header `X-Mera-Admin-Token`. Answers `404` unless `ROUTING_ADMIN_TOKEN` is set.

### `GET` and `DELETE /v1/chat/turns/:id`

Off unless `CHAT_TURN_RESUME_ENABLED=true`. A chat request sent with an `X-Mera-Turn-Id` header keeps running if the client disconnects. `GET` returns the stored bytes of the reply from `?after=<offset>`, with `X-Mera-Turn-Status`. `DELETE` stops the turn. A capability token cannot use either.
