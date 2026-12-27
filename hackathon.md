# Hackathon log

- **Project:** Standup Avatar
- **Event:** Build Break
- **What it does:** Turns a GitHub user's recent public commits and pull requests into a short talking-avatar standup video.
- **Live app:** https://geekusa33.github.io/standup-avatar/
- **Repo:** https://github.com/geekusa33/standup-avatar
- **Frontend:** Other (GitHub Pages via GitHub Actions)
- **Convex deployment:** https://agile-quail-609.convex.cloud
- **Components:** @convex-dev/rate-limiter
- **Partner stack:** convex, sentry, hedra
- **Convex features:** schema, indexes, queries, mutations, actions, scheduled functions, file storage, realtime queries, registered component
- **Auth:** none
- **AI models:** glm-5.3-flash (Hedra chat completions), elevenlabs-flash-v2 (Hedra TTS), omnihuman-15 (Hedra video), flux2-klein-9b (Hedra images)
- **Started:** 2026-12-27T18:21:18Z
- **Last updated:** 2026-12-27T18:36:00Z

## Partner evidence

- **Convex:** schema, queries, mutations, scheduled actions, file storage and the rate limiter component for the whole pipeline and gallery (`convex/schema.ts`, `convex/standups.ts`, `convex/pipeline.ts`, `convex/avatars.ts`, `convex/convex.config.ts`, `src/App.tsx`)
- **Sentry:** error capture in the browser with `@sentry/react`, plus an envelope reporter for pipeline errors (`src/main.tsx`, `convex/lib/sentry.ts`, `package.json`)
- **Hedra:** script writing via chat completions, ElevenLabs voice, Omnihuman 1.5 talking video and Flux.2 klein avatar images, each estimated before submit, through `api.hedra.com` with `HEDRA_API_KEY` (`convex/lib/hedra.ts`, `convex/pipeline.ts`, `convex/avatars.ts`)

## Log

### 2026-12-27 - 1b3e664
First version, started today. A visitor enters a GitHub username and date; a Convex
action reads public commits and PRs, a Hedra-hosted LLM writes a capped first-person
script, Hedra voices it and animates an avatar, and the video lands in Convex storage.
Each step patches the standup document so the page shows a live timeline; a public
gallery lists finished standups. Wallet guard rails: estimates before every job, a
daily cap, per-session and global rate limits, two jobs in flight, and a friendly 402
message. Unit tests cover the commit summariser and script prompt (`convex/pipeline.ts`,
`convex/standups.ts`, `convex/lib/summarize.ts`, `convex/lib/script.ts`, `tests/`).

### 2026-12-27 - d0104ab
Activity lookups now use only the GitHub search API, because the shared core API limit
ran out on the production deployment. Added a diagnostic action for the deployment's
GitHub limits. Verified on production: commits fetched, then a clean
insufficient-balance stop at the first Hedra call (`convex/lib/github.ts`, `convex/pipeline.ts`).

### 2026-12-27 - see next commit
First real end-to-end run on production: preset avatars generated with Flux.2 klein,
then a public user's commits became a 20-second Omnihuman video stored in Convex
storage and shown in the gallery. The voice track landed right at the 20-second cap,
so the script budget dropped from 46 to 40 words (`convex/lib/script.ts`).
