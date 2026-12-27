# Contributing to PatchWork

Thank you for helping build PatchWork. Keep changes focused, verifiable, and privacy-first.

## 20-Hour Sovereign Baseline

PatchWork runs on an asynchronous, self-scheduled 20-hour weekly baseline. There are no mandatory crunch deadlines or always-on expectations. Pick work that fits your schedule and communicate blockers early in your PR.

## Bounty Claim Lifecycle

Tasks eligible for external contributors carry the `bounty-candidate` label on `https://track.sunshade.icu`.

1. **Claim a task** before writing code.
   - Micro-chore leases last **4 hours**.
   - Standard task leases last **24 hours**.
2. **Branch from `staging`**:
   ```bash
   git fetch origin staging
   git checkout -b feat/<TASK-REF-ID> origin/staging
   ```
3. **Keep scope tight** to the task's acceptance criteria. Do not modify founder-only directories (`workers/*`, `supabase/migrations/*`, `src/lib/supabase.ts`, `src/store/useAuthStore.ts`) unless explicitly assigned.
4. **Target `staging`** in every pull request. Never commit directly to `main` or `staging`.

## Developer Certificate of Origin (DCO) & Commit Format

Sign off every commit with `-s` and tag it with the tracker reference ID:

```bash
git commit -s -m "feat(patchwork): [<TASK-REF-ID>] concise summary"
```

Include the `external_ref_id` in your PR description so automated tracking links your commit and PR status.

## Local Mock Mode

No live Supabase or Cloudflare secrets are required for UI, spatial, crypto, or test work:

```bash
npm install
cp .env.example .env.local
npm run seed:mock
npx expo start --web
```

## Pre-PR Verification Checklist

Run these checks locally before opening or updating a PR:

```bash
npx tsc --noEmit
npm test
npm run worker:test
npm run build:web
```

All checks must pass with zero compiler errors and zero fake production data. Empty queries must render clean empty states.
