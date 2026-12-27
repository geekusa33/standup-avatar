# Working notes

Running notes for the Build Break week 2 build (2026-12-27, Pacific time).

## Accounts and deployments
- Convex team `a-kalik`, project `standup-avatar`.
  - dev: trustworthy-manatee-933 (HEDRA_MOCK=1, so no Hedra spend while testing)
  - prod: agile-quail-609 (https://agile-quail-609.convex.cloud), DAILY_CAP=3
- Hedra: developer account, API key "standup-avatar" stored only as the Convex env var HEDRA_API_KEY on both deployments. Wallet started at $0.00.
- Sentry: org `andrew-kalik`, project `standup-avatar` (React). Browser DSN is public by design.
- GitHub: geekusa33/standup-avatar (public), Pages via Actions.

## Hedra facts learned
- Auth header: `Authorization: Key <key_id>:<secret>`.
- Estimate endpoint works with a $0 wallet; submits return 402 until funded.
- Prices seen today: Omnihuman 1.5 = $0.16 per second at 720p/1080p (partial second bills whole); ElevenLabs Flash v2 = $0.10 per 2,000 characters; Flux.2 klein 9B = $0.011 per image; glm-5.3-flash = $0.15 / $0.50 per 1M tokens.
- A ~18 second standup is roughly $2.90 of video plus under a cent of voice and text. $10 funds about three videos.
- Omnihuman input: `audio` (asset or uploaded url), `start_image` (uploaded url, max 5.2 MB), `resolution` 720p|1080p, `aspect_ratio` 16:9 only, optional `prompt`.
- TTS output has an `asset_id`, which chains straight into Omnihuman's `audio` input.
- GitHub's public events API no longer includes commit lists in PushEvent payloads, so the app uses the commit search API instead.

## Decisions
- Polling over webhooks: simpler, and Convex scheduled actions make it cheap.
- Daily cap set to 3 on prod because each video costs about $3.
- Placeholder preset images were staged (generated outside Hedra) so the UI works before the wallet is funded; `avatars:seed {"force": true}` replaces them with Hedra Flux.2 klein images once funded.

## Progress log
- 10:20 PT: app live on GitHub Pages; prod verified up to the Hedra call (402 handled, slot refunded).
- 10:28 PT: Andrew funded the Hedra wallet with $20.
- 10:30 PT: avatars:seed generated the 4 presets with Flux.2 klein ($0.044 total), replacing the staged placeholders.
- 10:33 PT: first real standup (waynesutton, Marcus avatar): 19.8 s voice, 20.0 s 1248x704 video, total cost $3.22. Wallet now $16.74.
- Voice ran ~2.4 words/s, so MAX_WORDS lowered to 40 to keep videos around 16-17 s (about $2.70 each).
