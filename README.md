# Standup Avatar

Type a GitHub username and get a short talking-avatar standup ("Yesterday I…, today I…, blockers…") made from that person's public commits and pull requests.

Live app: https://geekusa33.github.io/standup-avatar/

Built in one day for [Build Break](https://buildbreak.sh) week 2. It is a small demo, not a product.

## How it works

1. **Fetch** – a Convex action reads the user's public commits and pull requests for the chosen day and the day before from the GitHub search API (no token needed; results are cached for 30 minutes to respect rate limits). If there is nothing recent, it looks at the past week.
2. **Write** – the activity is summarised into a few bullets and sent to an open-weight LLM (`glm-5.3-flash`) through Hedra's OpenAI-compatible `POST /v3/chat/completions`. The script is cleaned and capped at about 40 words (under 20 seconds of speech).
3. **Voice** – Hedra runs ElevenLabs Flash v2 text-to-speech.
4. **Animate** – Hedra's Omnihuman 1.5 turns the voice track and an avatar image into a 720p talking video.
5. **Store and show** – the audio and video are saved in Convex file storage. Every step updates the standup document, so the page's realtime query shows a live timeline. Finished standups appear in a public gallery.

Hedra jobs are asynchronous: the app submits a job, then polls `GET /v3/jobs/{id}` from Convex scheduled actions.

### Keeping costs bounded

Omnihuman is billed per second of video, so the app is careful with the wallet:

- `POST /v3/models/{model}/estimate` is called before every voice, video and image job.
- Scripts are capped under 20 seconds, and a video whose estimate exceeds `MAX_VIDEO_COST_USD` is skipped.
- A global daily cap (`DAILY_CAP`), a per-session limit, a global burst limit (via the Convex rate limiter component) and at most two jobs in flight at once.
- A friendly message is shown when Hedra returns `402 INSUFFICIENT_BALANCE`, and failed runs give their slot back.
- `GENERATION_ENABLED=0` pauses new standups while keeping the gallery up.

### Avatars

Four preset avatars, each paired with a premade ElevenLabs voice. Preset images are generated once with Hedra's Flux.2 klein image model (`npx convex run avatars:seed`) and kept in Convex storage. Visitors can also upload their own front-facing photo.

## Stack

- **Convex** – database, queries, mutations, actions, scheduled functions, file storage, and the `@convex-dev/rate-limiter` component.
- **Hedra** – LLM chat completions, ElevenLabs TTS, Omnihuman 1.5 video and Flux.2 klein images, all through the Hedra v3 API.
- **Sentry** – `@sentry/react` in the browser, plus a small envelope reporter for pipeline errors in Convex.
- **Vite + React + TypeScript**, hosted on GitHub Pages.

## Run it yourself

```bash
npm install
npx convex dev            # creates a dev deployment and writes .env.local
npx convex env set HEDRA_API_KEY <your v3 key>   # or HEDRA_MOCK=1 to skip all Hedra calls
npx convex env set SENTRY_DSN <optional dsn>
npx convex run avatars:seed                      # about 4 cents of images
npm run dev
npm test                  # unit tests for the commit summariser and script prompt
```

Server environment variables: `HEDRA_API_KEY`, `HEDRA_MOCK`, `DAILY_CAP` (default 5), `MAX_VIDEO_COST_USD` (default 3.5), `GENERATION_ENABLED`, `SENTRY_DSN`, `GITHUB_TOKEN` (optional, raises GitHub limits). Browser: `VITE_CONVEX_URL`, `VITE_SENTRY_DSN`.

## Privacy

Only public GitHub data is read. Nothing is posted to GitHub. Videos are AI generated and labelled as such; please only upload a photo of yourself.

## AI assistance

This project was written with substantial help from an AI coding assistant (Hark), working under Andrew Kalik's direction. Commit messages note this too. The build log is in [`hackathon.md`](./hackathon.md).

## License

MIT
