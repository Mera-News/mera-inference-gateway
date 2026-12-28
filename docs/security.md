# How the gateway is protected

[Back to the README](../README.md). To report a problem, see [SECURITY.md](../SECURITY.md).

- **E2EE passthrough**: the gateway never decrypts or inspects message content on any route
- **Two plaintext routes, scoped**: `POST /v1/web-search` and `POST /v1/fact-check-claims` receive search terms in the clear because a third-party index must be queried with them. Both off by default; the query is never logged and never stored; nothing but the query text (plus optional language/age filters) is sent upstream. Neither can answer "no results" when it did not actually search: a disabled or throttled route returns `503 search-unavailable`
- **Stateless JWT auth**: tokens are checked against the auth service's published key set (JWKS), with no database. Job follow-up tokens are HMAC-signed with a server secret.
- **Capability tokens**: bound to one `requestId` on the jobs routes and gone after 2 hours. The other guarded routes accept them as a signed-in user until then
- **Rate limiting**: configurable per-window throttling via `@nestjs/throttler` (default: 30 req/60 s)
- **Helmet**: standard HTTP security headers on all responses
- **Input validation**: global `ValidationPipe` with `whitelist: true`
- **Bull Board**: fail-closed: returns `503` when credentials are not configured or the password is shorter than 32 characters
