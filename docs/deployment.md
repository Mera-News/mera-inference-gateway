# Deployment and your own fork

[Back to the README](../README.md)

## Deployment (Google Cloud Run)

### Build and push Docker image

```bash
docker build -t mera-inference-gateway .

# Tag and push to your container registry
docker tag mera-inference-gateway gcr.io/YOUR_PROJECT/mera-inference-gateway
docker push gcr.io/YOUR_PROJECT/mera-inference-gateway
```

### Deploy to Cloud Run

```bash
gcloud run deploy mera-inference-gateway \
  --image gcr.io/YOUR_PROJECT/mera-inference-gateway \
  --platform managed \
  --region us-central1 \
  --set-env-vars "NEAR_AI_API_KEY=your-key,NODE_ENV=production" \
  --set-env-vars "AUTH_JWKS_URL=https://auth.example.com/api/auth/jwks" \
  --set-env-vars "INFERENCE_REDIS_URL=redis://...,INFERENCE_JOBS_REDIS_URL=redis://..." \
  --set-env-vars "INFERENCE_CAPABILITY_SECRET=your-secret" \
  --port 8080 \
  --allow-unauthenticated
```

## Backend Requirements (BYO Backend)

This is a **standalone gateway release**. You must supply your own dependencies. The minimum requirements are:

| Dependency | Description |
|------------|-------------|
| **NEAR AI API key** | Obtain from [app.near.ai](https://app.near.ai/). The gateway forwards inference requests to `https://cloud-api.near.ai/v1`, or to RedPill (`https://tee.redpill.ai/v1`) when a request asks for it. |
| **Auth service with JWKS** | Any service that issues JWTs signed with EdDSA and exposes a JWKS endpoint. Must set the `iss` claim to the value of `AUTH_JWT_ISSUER` (default `mera-server-auth`). The gateway uses `createRemoteJWKSet` from `jose` for stateless, no-database JWT verification. Mera uses [Better Auth](https://better-auth.com) with the `jwt()` plugin enabled. |
| **Redis 7+ (BullMQ)** | BullMQ queue backend. Set `INFERENCE_REDIS_URL`. |
| **Redis 7+ (job store)** | Dedicated instance holding job payloads/results. Set `INFERENCE_JOBS_REDIS_URL`. Every key carries a TTL: job hash + results expire after ~24 h, request bodies after ~2 h. |
| **Expo push account** | Optional. Set `EXPO_ACCESS_TOKEN` to enable silent push notifications on job completion. Without it, notifications are silently skipped; clients must poll for results instead. |

## Configuring for Your Own Fork

Before deploying a fork publicly you must update the following:

- **Auth issuer**: set `AUTH_JWT_ISSUER` to match the `iss` claim your auth service puts in its JWTs, and set `AUTH_JWKS_URL` to your JWKS endpoint. The two must match or every request will be rejected with `401`.
- **Secrets**: generate a fresh `INFERENCE_CAPABILITY_SECRET` (`openssl rand -hex 32`). Never reuse the value from any other environment.
- **CORS**: set `CORS_ORIGIN` to your client's origin.
- **Bull Board credentials**: set `BULLBOARD_ADMIN_USERNAME` and `BULLBOARD_ADMIN_PASSWORD`. The admin UI returns `503` until both are configured, with a password of at least 32 characters. This is intentional (fail-closed).
- **Branding**: the code is under the GNU Affero General Public License v3.0 (AGPL-3.0-only), but the Mera names and logos are not. Give your fork a different name; see [TRADEMARK.md](../TRADEMARK.md).

See [TRADEMARK.md](../TRADEMARK.md) for the full trademark policy.
