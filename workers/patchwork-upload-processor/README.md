# PatchWork Upload Processor & Unified Edge Worker

Consolidated Cloudflare Worker replacing the retired Render backend and AWS Lambda functions (PTW-11).

## Architecture & Responsibilities

1. **HTTP API (`fetch`)**:
   - `GET /health`: Health probe returning service status and UTC timestamp.
   - `GET /api/nodes?min_lat=&min_lng=&max_lat=&max_lng=`: Spatial bounding-box query against `patchwork.nodes` in Supabase.
   - `POST /api/ports/request-upload`: Authenticates caller JWT with Supabase, issues Cloudflare R2 S3-presigned PUT URL (`ports/<uploadId>.jpg`, 15-minute expiration, 5s timeout guard).
   - `POST /api/storage/request-upload`: Backward-compatibility alias for legacy mobile clients.
   - `POST /api/cron/bounty-trigger`: HTTP fallback trigger for 7-day critter bounty sweep (`Authorization: Bearer <CRON_SECRET>`).
   - `POST /api/cron/archive-nodes`: HTTP fallback trigger for 28-day soft-archive sweep (`Authorization: Bearer <CRON_SECRET>`).

2. **Cloudflare Queues Consumer (`queue`)**:
   - Listens to `patchwork-upload-queue` notifications from R2 staging bucket (`patchwork-ports-stag`).
   - Fetches uploaded image buffer from staging.
   - Computes SHA-256 fingerprint via the Web Crypto API (`crypto.subtle.digest`).
   - Copies image to production R2 bucket (`patchwork-ports`) at `ports/prod/<uploadId>.jpg`.
   - Generates Uber H3 index at resolution 10.
   - Upserts node into `patchwork.nodes` in Supabase with `status: 'awaiting_verification'` and `sync_status: 'synced'`.
   - Deletes staging object to prevent storage bloat.

3. **Cloudflare Scheduled Cron Triggers (`scheduled`)**:
   - `5 0 * * *` (00:05 UTC): Daily critter bounty sweep. Paginates through nodes in `awaiting_verification` older than 7 days, dispatches webhook to `WEBHOOK_URL`, and marks `bounty_triggered: true`.
   - `10 0 * * *` (00:10 UTC): Daily soft-archive sweep. Marks `awaiting_verification` nodes older than 28 days as `status: 'archived'`.

---

## Configuration & Environment Variables

### Wrangler Variables (`[vars]` in `wrangler.toml`)
- `R2_BUCKET_NAME`: Default staging bucket name (`patchwork-ports-stag`).
- `WEBHOOK_URL`: Target URL for the critter bounty webhook.
- `ALLOWED_ORIGINS`: Allowed CORS origins for web clients (`*` or comma-separated list e.g. `https://patchwork.app,http://localhost:8081`).
- `REQUIRE_HARDWARE_ATTESTATION`: Set to `"true"` to enforce hardware attestation headers (`x-device-attestation` / `x-hardware-attestation`) on upload requests.
- `R2_PUBLIC_BASE_URL`: Public R2 custom domain attached to the production `patchwork-ports` bucket (`https://ports-stag.patchwork.sunshade.icu` for staging, `https://ports.patchwork.sunshade.icu` for production) with Cloudflare Image Transformations enabled on the zone so `GET /api/nodes` returns `/cdn-cgi/image/` `image_url` and `thumbnail_url` variants (`PTW-10`).
- `IMAGE_TRANSFORM_ENABLED`: Set to `"true"` (default) to emit `/cdn-cgi/image/` transformation URLs, or `"false"` to fall back to raw public R2 object URLs.

### R2 Event Notification Setup
To route staging bucket upload events (`object-create`) into the Cloudflare Queue, provision the notification rule via Wrangler:
```sh
npx wrangler r2 bucket notification create patchwork-ports-stag --event-type object-create --queue patchwork-upload-queue
```
To verify the notification:
```sh
npx wrangler r2 bucket notification list patchwork-ports-stag
```

### Production Upload Isolation
Production must not consume the staging queue: Cloudflare Queues supports only one active consumer per queue, and the consumer deletes input objects after processing. Provision isolated production input resources before deploying `--env production`:
```sh
npx wrangler r2 bucket create patchwork-ports-prod-stag
npx wrangler queues create patchwork-upload-queue-production
npx wrangler queues create patchwork-upload-dlq-production
npx wrangler r2 bucket notification create patchwork-ports-prod-stag --event-type object-create --queue patchwork-upload-queue-production
npx wrangler r2 bucket cors set patchwork-ports-prod-stag --file r2-cors-production.json
```
The production Worker reads from `patchwork-ports-prod-stag` and promotes processed images into `patchwork-ports`. Staging continues to read from `patchwork-ports-stag` through `patchwork-upload-queue`.

### Wrangler Secrets (`wrangler secret put <NAME> --env production`)
Configure these environment-specific secrets in Cloudflare for production:
```sh
cd workers/patchwork-upload-processor
npx wrangler secret put SUPABASE_URL --env production
npx wrangler secret put SUPABASE_SERVICE_KEY --env production
npx wrangler secret put R2_ACCOUNT_ID --env production
npx wrangler secret put R2_ACCESS_KEY_ID --env production
npx wrangler secret put R2_SECRET_ACCESS_KEY --env production
npx wrangler secret put CRON_SECRET --env production
```

---

## Local Development & Testing

```sh
# Run worker test suite
npm run worker:test  # (from repository root)
# or
npm test             # (inside workers/patchwork-upload-processor)

# Typecheck worker
npm run typecheck    # (inside workers/patchwork-upload-processor)

# Local dev server
npm run dev
```

## Deployment

Deploy the staging/default worker to Cloudflare:
```sh
npm run worker:deploy  # (from repository root)
# or
npm run deploy:staging # (inside workers/patchwork-upload-processor)
```

Deploy the explicit production environment (branded as `https://patchwork-api.sunshade.icu`):
```sh
npm run worker:deploy:production  # (from repository root)
# or
npm run deploy:production         # (inside workers/patchwork-upload-processor)
```

The production environment is named `patchwork-upload-processor-production` by Wrangler's environment naming rules. Its public API hostname is independent of that Worker name because `patchwork-api.sunshade.icu` is configured as a custom domain in `wrangler.toml`.
