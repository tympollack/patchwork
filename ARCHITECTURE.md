# PatchWork Architecture & Security Boundaries

PatchWork separates citizen field capture, edge media verification, and spatial storage so no single client compromise exposes raw reporter movement trails or backend secrets.

## System Data Flow

```mermaid
flowchart LR
    Client["Expo Client\n(Web PWA / Native App)"]
    LocalDB["Offline Store\n(IndexedDB / WatermelonDB)"]
    PagesProxy["Cloudflare Pages\n(/api/* Proxy)"]
    Worker["Cloudflare Worker\n(patchwork-upload-processor)"]
    R2Stag["Cloudflare R2\n(Staging Bucket)"]
    Queue["Cloudflare Queue\n(patchwork-upload-queue)"]
    R2Prod["Cloudflare R2\n(patchwork-ports)"]
    DB["Supabase PostGIS\n(patchwork schema)"]
    Hub["SunShade Hub\n(Bounty Webhooks)"]

    Client -->|"Save Ghost Node offline"| LocalDB
    Client -->|"Request presigned PUT"| PagesProxy
    PagesProxy --> Worker
    Client -->|"Direct PUT image"| R2Stag
    R2Stag -->|"object-create event"| Queue
    Queue --> Worker
    Worker -->|"Verify SHA-256 & promote"| R2Prod
    Worker -->|"Upsert H3 node"| DB
    Worker -.->|"Signed server-side event"| Hub
```

## Core Subsystems

1. **Expo Client (`src/`, `App.tsx`, `public/`)**: Renders the Map, Ledger, Capture, and Settings tabs. Web builds export to `dist/` with a content-addressed service worker (`public/sw.js`) and strict response headers (`public/_headers`).
2. **Offline Ghost Node Storage**: Browser clients store verifier-scoped reports in transactional IndexedDB (`src/store/useNodeStore.web.ts`). Native clients persist to WatermelonDB + SQLite (`src/store/useNodeStore.ts`). Pending captures flush automatically on reconnect via exponential backoff (`src/lib/sync/ghostNodeQueue.ts`).
3. **Edge Media Pipeline (`workers/patchwork-upload-processor/`)**: Consolidates presigned R2 URL issuance, upload validation (JPEG magic bytes, 25 MB cap, optional SHA-256 digest matching), H3 spatial indexing, and lifecycle Cron Triggers (`5 0 * * *` Day-7 bounty dispatch, `10 0 * * *` Day-28 soft archive).
4. **Spatial Database (`sunshade-db-platform/supabase/migrations/`)**: All migrations live in the shared `sunshade-db-platform` repository using append-only timestamps under the explicit `patchwork` schema. Verified nodes retain immutable audit records and support PostGIS bounding-box queries (`patchwork.nodes_in_bbox`).

## Privacy & Separation Guarantees

- **Client-Side SHA-256 Attestation**: `src/lib/crypto/attestationHash.ts` computes deterministic 64-character hex SHA-256 digests using WebCrypto over image bytes, rounded coordinates, and capture timestamps. Identical inputs produce identical hashes across web and native runtimes.
- **H3 Spatial Privacy Bucketing**: Citizen captures are indexed into Uber H3 cells (`src/lib/geo/h3Privacy.ts`, `src/utils/h3Spatial.ts`) across Resolution 7 (~1.2 km neighborhood), Resolution 8 (~460 m corridor), and Resolution 10 (~66 m block). Public ledger queries and dossier exports expose snapped centroids and H3 cell aggregates without reporter `user_id` values or raw GPS trails.
- **Cross-App Webhook Separation**: PatchWork's civic ledger never embeds gamification logic or Hub secret keys in the client bundle. Server-side bounty events (`PATCHWORK_NODE_LOGGED`, `PATCHWORK_NODE_VERIFIED`) are emitted solely from the Cloudflare Worker via `workers/patchwork-upload-processor/src/hubBountyClient.ts` with deterministic idempotency keys (`pw:{eventType}:{nodeId}:{userId}`).

## Founder-Only Off-Limits Directories

External contributors and automated bounty PRs must not modify these security-sensitive paths without explicit maintainer approval:

- `sunshade-db-platform/supabase/migrations/*` (database schema, RLS policies, and PostGIS RPCs)
- `workers/*` (Cloudflare Worker secrets, R2 bindings, queue consumers, and webhook signing)
- `src/lib/supabase.ts` and `src/store/useAuthStore.ts` (cross-domain `.sunshade.icu` auth and session handling)
- `functions/api/[[path]].js` (same-origin edge API proxy)

## Node Lifecycle State Machine

- `pending` / `pending_sync`: Captured locally; awaiting upload or network sync.
- `awaiting_verification` (`ACTIVE GHOST`): Uploaded to R2 and queued for community verification (Days 1–6).
- Day 7 (`bounty_triggered = true`): Unverified Ghost Nodes trigger a signed webhook to the Hub Bounty Engine for third-party corroboration.
- `verified`: Confirmed by community verifiers; eligible for public catalog display and municipal dossier export.
- `archived`: Unverified nodes older than 28 days soft-archive automatically without deleting historical civic records.
