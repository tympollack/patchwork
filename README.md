# PatchWork

PatchWork is a zero-knowledge, cryptographically verified civic infrastructure mapping app ("The Blueprint") for logging road hazards, potholes, and urban compliance failures.

## Features

- **Dark/Cyan Map Interface**: Full-screen OpenStreetMap viewport with H3 hexagonal privacy masking and hollow cyan Ghost Nodes for unverified hazards.
- **Offline-First Capture**: Records reports locally in IndexedDB (web) or WatermelonDB (native) when offline, then syncs automatically when connectivity returns.
- **SHA-256 Attestation**: Computes deterministic 64-character SHA-256 digests over image bytes, rounded coordinates, and capture timestamps for tamper-evident civic records.
- **Civic Ledger & Dossier Export**: Filterable ledger with expandable attestation cards and PII-stripped CSV/JSON municipal dossier exports.
- **Cloudflare Edge Pipeline**: Uploads flow directly to Cloudflare R2 via presigned PUT URLs, are verified and indexed by a consolidated Cloudflare Worker, and persist to Supabase PostGIS.

## Local Setup (Mock Mode)

External contributors can run PatchWork locally without live Supabase or Cloudflare credentials:

```bash
npm install
cp .env.example .env.local
npm run seed:mock
npx expo start --web
npm test
```

Key verification commands:

- `npx tsc --noEmit` — Type-check the Expo app (`npm run build`)
- `npm test` — Run the Jest test suite
- `npm run worker:test` — Run the Cloudflare Worker Vitest suite
- `npm run build:web` — Export the Cloudflare Pages PWA bundle to `dist/`
- `npm run seed:mock` — Generate deterministic H3 Resolution 7/8 mock fixtures into `.expo/mock-seed.json`

## Tech Stack

- **Client**: Expo ~55, React Native 0.83, React 19, TypeScript 5.9, Zustand
- **Spatial & Crypto**: `h3-js` (Resolutions 7, 8, and 10), WebCrypto SHA-256
- **Offline Storage**: Transactional IndexedDB (web), WatermelonDB + SQLite (native)
- **Edge Infrastructure**: Cloudflare Pages (`dist/`), Cloudflare Workers (`workers/patchwork-upload-processor`), Cloudflare R2, Cloudflare Queues, Cron Triggers
- **Database**: Supabase PostgreSQL + PostGIS (`patchwork` schema)

## SunShade Terminal Aesthetic Tokens

PatchWork uses the high-contrast SunShade dark/cyan terminal palette defined in [src/theme/tokens.ts](src/theme/tokens.ts):

| Token | Hex | Role |
| :--- | :--- | :--- |
| `terminalCanvas` | `#0B0F14` | Primary dark canvas |
| `terminalSurface` | `#111827` | Elevated cards and drawers |
| `primaryCyan` | `#06B6D4` | Active navigation and controls |
| `telemetryCyan` | `#00FFFF` | Live coordinates, hashes, Ghost Nodes |
| `verifiedEmerald` | `#10B981` | Verified infrastructure nodes |
| `warningAmber` | `#F59E0B` | Pending sync and warnings |
| `burntOrange` | `#CC5500` | SunShade brand accent |

Navigation, headers, and instructions use Sans-Serif typography. Coordinates, H3 indexes, timestamps, and SHA-256 digests use Monospace typography.

## Cloudflare Pages PWA Deployment

The web client exports as a Metro single-page app with installable PWA metadata and an offline-capable service worker. Browser reports are stored per signed-in verifier inside transactional IndexedDB records.

```bash
# Build the web bundle into dist/
npm run build:web

# Deploy to staging / preview Cloudflare Pages
npm run deploy:web

# Explicit production deployment (main branch)
npm run deploy:web:production
```

Cloudflare resources:

- **Production PWA**: `https://patchwork.sunshade.icu` (Pages project `patchwork`, output `dist/`, functions `functions/`)
- **Staging PWA**: `https://patchwork-stag.sunshade.icu`
- **Production Worker API**: `https://patchwork-api.sunshade.icu` (`workers/patchwork-upload-processor --env production`)
- **R2 Buckets**: `patchwork-ports-stag` (staging), `patchwork-ports-prod-stag` (production intake), `patchwork-ports` (verified production storage)
- **Queues**: `patchwork-upload-queue` / `patchwork-upload-dlq` (staging), `patchwork-upload-queue-production` / `patchwork-upload-dlq-production` (production)

Required Pages environment variables:

- `EXPO_PUBLIC_SUPABASE_URL`
- `EXPO_PUBLIC_SUPABASE_ANON_KEY`
- `PATCHWORK_WORKER_ORIGIN` (optional upstream proxy override for `functions/api/[[path]].js`)
- `EXPO_PUBLIC_PATCHWORK_MOCK_MODE` (`true` for zero-secret local development)

First-time Worker secrets are pushed with `wrangler secret put <NAME>` (`--env production` for production): `SUPABASE_URL`, `SUPABASE_SERVICE_KEY`, `R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, and `CRON_SECRET` (plus optional `HUB_BOUNTY_WEBHOOK_SECRET` and `SUNSHADE_HMAC_SECRET`).

See [ARCHITECTURE.md](ARCHITECTURE.md) for system boundaries and [CONTRIBUTING.md](CONTRIBUTING.md) for bounty claim rules.

## License

See [LICENSE](LICENSE).
