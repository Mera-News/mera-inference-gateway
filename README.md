# mera-inference-gateway

The server that relays the Mera News app's encrypted AI requests to the companies that run the models.

## Where this fits

Most people want [the app](https://github.com/Mera-News/mera-app), or to [run Mera News themselves](https://github.com/Mera-News/mera-news-pod), and neither needs this repository.\
This repository is for people who want to read how encrypted requests are relayed, or run a relay of their own for an app they build.

It sends requests to NEAR AI and RedPill, which run models inside trusted execution environments (sealed hardware). It does not decrypt message content.

## What passes through

**The inference path is a pipe for ciphertext.** On the inference routes (`POST /v1/chat/completions`, `POST /v1/chat/completions/batch`, `POST /v1/inference/jobs` and their results) the gateway checks the caller's token and forwards the request to NEAR AI or RedPill. The Mera News app encrypts message content to a key from the model's attestation report, so the gateway passes only ciphertext it cannot read. The gateway does not check that content is encrypted: a client that sends plain text gets it relayed as plain text. In plain text the gateway sees the model name, the other request parameters, the E2EE public keys in the headers, the account id, and the size and timing of each request.

```
Client (E2EE encrypt) --> mera-inference-gateway --> NEAR AI (TEE decrypt + infer)
         ^                    |                              |
         |                    | Auth only                    | Encrypted response
         |                    | (never reads                 |
         |                    |  message content)            v
         +----------------------------------------------------+
```

Two routes are different. `POST /v1/web-search` and `POST /v1/fact-check-claims` receive the search text in plain text, because a search index cannot be queried with ciphertext. Both are off by default, and the text is not logged or stored. See [the two exceptions](docs/api.md#the-two-exceptions-post-v1web-search-and-post-v1fact-check-claims).

## Try it

You need:

- Node.js 24 (the version the Dockerfile, `.nvmrc` and CI use)
- A NEAR AI API key from [app.near.ai](https://app.near.ai/)
- An auth service that signs JWTs with EdDSA and publishes a JWKS endpoint
- Redis 7 or newer, for the queues (`INFERENCE_REDIS_URL`) and the job store (`INFERENCE_JOBS_REDIS_URL`); one instance can serve both while developing

```bash
git clone https://github.com/Mera-News/mera-inference-gateway.git
cd mera-inference-gateway
npm install
cp .env.example .env   # fill in the required values
npm run start:dev
curl http://localhost:8080/health   # {"status":"ok"}
```

For production, `npm run build`, then `npm run start:prod`.

## A first change

[`.env.example`](.env.example) lacks several settings the code reads, such as `FACT_CHECK_TOOLS_ENABLED` and `REDPILL_API_KEY`. Add them with a short comment each, using [the configuration table](docs/configuration.md).

## Routes

| Route | What it does |
|---|---|
| `POST /v1/chat/completions` | Streaming chat |
| `POST /v1/chat/completions/batch` | Several requests in one answer |
| `POST /v1/inference/jobs`, `GET /v1/inference/jobs/:requestId/results` | Jobs run in the background |
| `POST /v1/web-search`, `POST /v1/fact-check-claims` | Plain text lookups, off by default |
| `GET /api/attestation/report`, `GET /api/attestation/compose-file` | Relays the model provider's attestation report |
| `GET /v1/routing` | Which models are used, and in what order |
| `GET /health` | Health check |

## What this repository can and cannot show

A push to `main` builds this Dockerfile on Google Cloud Build and deploys the image to Mera Labs' Cloud Run service, labelled with the commit. That is the link between this code and the running gateway, and it is Mera Labs' word, not a proof. The build is not reproducible, the base image is pinned by tag rather than digest, images are not signed, and no image digest or deployed commit is published. The gateway runs on ordinary Cloud Run, not in a trusted execution environment, so nothing attests the code it runs. The design treats the gateway as untrusted: message privacy depends on the Mera News app checking the model's attestation, not on this server. Reproducible builds and signed release digests are not in place yet.

## Documentation

- [API](docs/api.md): every route, header, limit and status code
- [Configuration](docs/configuration.md): every setting
- [Deployment and your own fork](docs/deployment.md): Cloud Run, what you must supply, what you must change
- [How the gateway is protected](docs/security.md)

## Contributing

Issues and pull requests are welcome. See [CONTRIBUTING.md](CONTRIBUTING.md). For security problems, see [SECURITY.md](SECURITY.md); do not open a public issue.

Follow Mera News on [LinkedIn](https://www.linkedin.com/company/mera-labs-b-v/), [Instagram](https://www.instagram.com/mera_news_nl), [X](https://x.com/meranewsnl), [YouTube](https://www.youtube.com/@MeraLabsBV) and [Reddit](https://www.reddit.com/r/MeraNews/). It is made by [Abhijeet Chakraborty](https://www.linkedin.com/in/abhijeet1403/) in Amsterdam.

## Licence and name

Copyright Mera Labs B.V.

This code is open source under the GNU Affero General Public License v3.0 (AGPL-3.0-only). See [LICENSE](LICENSE).

In short: you may run it, change it, share it and sell it. If you pass it on, changed or not, you
must offer the people who get it the source code under the same licence. If you change it and let
people use your version over a network, you must offer them its source code too. Running an unchanged
copy as a service does not require that. This summary is not the licence. The `LICENSE` file is.

The licence does not cover the Mera News and Mera Protocol names and logos. "Mera News" is filed as an EU trademark and is not registered. See [TRADEMARK.md](TRADEMARK.md).
To use the code without sharing your own, see [COMMERCIAL.md](COMMERCIAL.md).

For licensing questions: contact@mera.news
