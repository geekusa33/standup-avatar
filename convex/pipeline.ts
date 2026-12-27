// The standup pipeline: GitHub activity -> script -> voice -> talking video.
// Each step updates the standup document, so the page's realtime query shows progress.
// Hedra jobs are asynchronous; we poll GET /v3/jobs/{id} from scheduled actions.
import { v } from "convex/values";
import { internal } from "./_generated/api";
import { internalAction, internalMutation, internalQuery, type ActionCtx } from "./_generated/server";
import type { Doc, Id } from "./_generated/dataModel";
import { activitySummary, standupStatus } from "./schema";
import { GitHubError, fetchActivity } from "./lib/github";
import { summarizeActivity, type ActivitySummary } from "./lib/summarize";
import { MAX_SECONDS, buildScriptPrompt, cleanScript, countWords, fallbackScript } from "./lib/script";
import {
  TTS_MODEL,
  VIDEO_MODEL,
  VIDEO_USD_PER_SECOND,
  HedraError,
  chat,
  estimate,
  friendlyHedraMessage,
  getBalance,
  getJob,
  isMockMode,
  submit,
  uploadFile,
} from "./lib/hedra";
import { reportToSentry } from "./lib/sentry";
import { utcDay } from "./standups";

const CACHE_TTL_MS = 30 * 60 * 1000;
const POLL_MS = { tts: 3000, video: 6000 } as const;
const MAX_POLLS = { tts: 60, video: 150 } as const; // ~3 min for voice, ~15 min for video

function maxVideoCost(): number {
  const n = Number(process.env.MAX_VIDEO_COST_USD ?? "3.5");
  return Number.isFinite(n) ? n : 3.5;
}

// ---------- internal data helpers ----------

export const load = internalQuery({
  args: { id: v.id("standups") },
  handler: async (ctx, { id }) => {
    const s = await ctx.db.get("standups", id);
    if (!s) return null;
    const avatar = s.avatarId ? await ctx.db.get("avatars", s.avatarId) : null;
    return { standup: s, imageId: s.uploadedImageId ?? avatar?.imageId ?? null };
  },
});

export const advance = internalMutation({
  args: {
    id: v.id("standups"),
    status: standupStatus,
    note: v.optional(v.string()),
    summary: v.optional(activitySummary),
    githubAvatarUrl: v.optional(v.string()),
    script: v.optional(v.string()),
    ttsJobId: v.optional(v.string()),
    ttsAssetId: v.optional(v.string()),
    videoJobId: v.optional(v.string()),
    audioId: v.optional(v.id("_storage")),
    videoId: v.optional(v.id("_storage")),
    durationMs: v.optional(v.number()),
    estimatedCostUsd: v.optional(v.number()),
    addCostUsd: v.optional(v.number()),
  },
  handler: async (ctx, { id, status, note, addCostUsd, ...patch }) => {
    const s = await ctx.db.get("standups", id);
    if (!s || s.status === "error") return;
    const timeline = s.status === status && !note ? s.timeline : [...s.timeline, { status, at: Date.now(), note }];
    const clean = Object.fromEntries(Object.entries(patch).filter(([, val]) => val !== undefined));
    await ctx.db.patch("standups", id, {
      ...clean,
      status,
      timeline,
      ...(addCostUsd ? { costUsd: (s.costUsd ?? 0) + addCostUsd } : {}),
    });
    if (addCostUsd) {
      const day = utcDay(s._creationTime);
      const usage = await ctx.db.query("usage").withIndex("by_day", (q) => q.eq("day", day)).unique();
      if (usage) await ctx.db.patch("usage", usage._id, { spentUsd: usage.spentUsd + addCostUsd });
    }
  },
});

export const fail = internalMutation({
  args: { id: v.id("standups"), code: v.string(), message: v.string() },
  handler: async (ctx, { id, code, message }) => {
    const s = await ctx.db.get("standups", id);
    if (!s || s.status === "done" || s.status === "error") return;
    await ctx.db.patch("standups", id, {
      status: "error",
      errorCode: code,
      errorMessage: message,
      timeline: [...s.timeline, { status: "error", at: Date.now(), note: message }],
    });
    // Nothing was charged, so give the slot back to today's cap.
    if (!s.costUsd) {
      const usage = await ctx.db.query("usage").withIndex("by_day", (q) => q.eq("day", utcDay(s._creationTime))).unique();
      if (usage && usage.started > 0) await ctx.db.patch("usage", usage._id, { started: usage.started - 1 });
    }
  },
});

export const readCache = internalQuery({
  args: { key: v.string() },
  handler: async (ctx, { key }) => ctx.db.query("activityCache").withIndex("by_key", (q) => q.eq("key", key)).unique(),
});

export const writeCache = internalMutation({
  args: { key: v.string(), summary: activitySummary, githubAvatarUrl: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const existing = await ctx.db.query("activityCache").withIndex("by_key", (q) => q.eq("key", args.key)).unique();
    if (existing) await ctx.db.patch("activityCache", existing._id, { ...args, fetchedAt: Date.now() });
    else await ctx.db.insert("activityCache", { ...args, fetchedAt: Date.now() });
  },
});

// ---------- steps ----------

async function failWith(ctx: ActionCtx, id: Id<"standups">, err: unknown, step: string) {
  let code = "UNKNOWN";
  let message = "Something went wrong while making this standup.";
  if (err instanceof GitHubError) {
    code = `GITHUB_${err.code}`;
    message =
      err.code === "RATE_LIMITED"
        ? `GitHub is rate limiting public lookups right now. Please try again in about ${Math.ceil((err.retryAfterSeconds ?? 60) / 60)} minute(s).`
        : err.message;
  } else if (err instanceof HedraError) {
    ({ code, message } = friendlyHedraMessage(err));
  } else if (err instanceof Error && err.message.startsWith("USER:")) {
    code = "REJECTED";
    message = err.message.slice(5);
  }
  if (code !== "GITHUB_NOT_FOUND" && code !== "INSUFFICIENT_BALANCE" && code !== "REJECTED") {
    await reportToSentry(err, { step, standupId: id, code });
  }
  await ctx.runMutation(internal.pipeline.fail, { id, code, message });
}

async function getSummary(ctx: ActionCtx, s: Doc<"standups">): Promise<{ summary: ActivitySummary; avatarUrl?: string }> {
  const key = `${s.username.toLowerCase()}:${s.date}`;
  const cached = await ctx.runQuery(internal.pipeline.readCache, { key });
  if (cached && Date.now() - cached.fetchedAt < CACHE_TTL_MS) {
    return { summary: cached.summary as ActivitySummary, avatarUrl: cached.githubAvatarUrl };
  }
  // Search API only (it has its own rate limit, separate from the core API that shared IPs exhaust).
  let activity = await fetchActivity(s.username, s.date, 1);
  if (activity.commits.length === 0 && activity.pullRequests.length === 0) {
    activity = await fetchActivity(s.username, s.date, 7);
  }
  const summary = summarizeActivity(activity.login, s.date, activity.commits, activity.pullRequests);
  const avatarUrl = activity.avatarUrl ?? undefined;
  await ctx.runMutation(internal.pipeline.writeCache, { key, summary, githubAvatarUrl: avatarUrl });
  return { summary, avatarUrl };
}

export const start = internalAction({
  args: { id: v.id("standups") },
  handler: async (ctx, { id }) => {
    const loaded = await ctx.runQuery(internal.pipeline.load, { id });
    if (!loaded) return;
    const s = loaded.standup;
    try {
      // 1. Fetch commits.
      await ctx.runMutation(internal.pipeline.advance, { id, status: "fetching" });
      const { summary, avatarUrl } = await getSummary(ctx, s);
      await ctx.runMutation(internal.pipeline.advance, {
        id,
        status: "writing",
        summary,
        githubAvatarUrl: avatarUrl,
        note: summary.empty
          ? "No public activity found"
          : `${summary.commitCount} commits, ${summary.prCount} pull requests (${summary.windowLabel})`,
      });

      // 2. Write the script.
      let script: string;
      if (s.mock) {
        script = fallbackScript(summary);
      } else {
        const raw = await chat(buildScriptPrompt(summary));
        script = cleanScript(raw);
        if (countWords(script) < 8 || !/^yesterday|^this past week|^last week/i.test(script)) {
          script = fallbackScript(summary);
        }
      }

      if (s.mock) {
        await ctx.runMutation(internal.pipeline.advance, { id, status: "voicing", script, note: "Mock mode: voice skipped" });
        await ctx.runMutation(internal.pipeline.advance, { id, status: "animating", note: "Mock mode: video skipped" });
        await ctx.runMutation(internal.pipeline.advance, { id, status: "done", note: "Mock run finished (no Hedra calls)" });
        return;
      }

      // 3. Voice it with ElevenLabs Flash v2 through Hedra. Estimate first, always.
      const ttsInput = { text: script, voice_id: s.voiceId, speed: 1.05, stability: 0.6, language: "en" };
      const ttsCost = await estimate(TTS_MODEL, ttsInput);
      const ack = await submit(TTS_MODEL, ttsInput, `${id}-tts`);
      await ctx.runMutation(internal.pipeline.advance, {
        id,
        status: "voicing",
        script,
        ttsJobId: ack.job_id,
        estimatedCostUsd: ttsCost,
        note: `Voice job queued (estimate $${ttsCost.toFixed(3)})`,
      });
      await ctx.scheduler.runAfter(POLL_MS.tts, internal.pipeline.poll, { id, kind: "tts", attempt: 0 });
    } catch (err) {
      await failWith(ctx, id, err, "start");
    }
  },
});

async function download(url: string): Promise<Blob> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Download failed with ${res.status}`);
  return await res.blob();
}

async function startVideo(ctx: ActionCtx, id: Id<"standups">, audioAssetId: string, audioMs: number) {
  const loaded = await ctx.runQuery(internal.pipeline.load, { id });
  if (!loaded?.imageId) throw new Error("USER:The avatar image is missing.");
  const image = await ctx.storage.get(loaded.imageId);
  if (!image) throw new Error("USER:The avatar image is missing.");
  const imageUrl = await uploadFile(image, `avatar-${loaded.imageId}.${image.type.includes("png") ? "png" : "jpg"}`);

  const input = {
    audio: { source: "asset", asset_id: audioAssetId },
    start_image: { source: "url", url: imageUrl },
    resolution: "720p",
    aspect_ratio: "16:9",
    prompt: "A person giving a short, friendly daily standup update to their team on a video call, natural head movement and gestures.",
  };
  let cost: number;
  try {
    cost = await estimate(VIDEO_MODEL, input);
  } catch (err) {
    if (err instanceof HedraError && err.status === 402) throw err;
    cost = Math.ceil(audioMs / 1000) * VIDEO_USD_PER_SECOND; // conservative fallback from the list price
  }
  if (cost > maxVideoCost()) {
    throw new Error(`USER:This video would cost more than the demo allows ($${cost.toFixed(2)}), so it was skipped.`);
  }
  const ack = await submit(VIDEO_MODEL, input, `${id}-video`);
  await ctx.runMutation(internal.pipeline.advance, {
    id,
    status: "animating",
    videoJobId: ack.job_id,
    estimatedCostUsd: (loaded.standup.estimatedCostUsd ?? 0) + cost,
    note: `Omnihuman 1.5 job queued (estimate $${cost.toFixed(2)})`,
  });
  await ctx.scheduler.runAfter(POLL_MS.video, internal.pipeline.poll, { id, kind: "video", attempt: 0 });
}

export const poll = internalAction({
  args: { id: v.id("standups"), kind: v.union(v.literal("tts"), v.literal("video")), attempt: v.number() },
  handler: async (ctx, { id, kind, attempt }) => {
    const loaded = await ctx.runQuery(internal.pipeline.load, { id });
    if (!loaded || loaded.standup.status === "error" || loaded.standup.status === "done") return;
    const s = loaded.standup;
    const jobId = kind === "tts" ? s.ttsJobId : s.videoJobId;
    if (!jobId) return;
    try {
      const job = await getJob(jobId);
      if (job.status === "IN_QUEUE" || job.status === "IN_PROGRESS") {
        if (attempt >= MAX_POLLS[kind]) throw new Error(`USER:The ${kind === "tts" ? "voice" : "video"} job took too long. Please try again later.`);
        await ctx.scheduler.runAfter(POLL_MS[kind], internal.pipeline.poll, { id, kind, attempt: attempt + 1 });
        return;
      }
      const output = job.outputs?.[0];
      if (job.status !== "COMPLETED" || !output || output.status !== "COMPLETED" || !output.url) {
        const reason = job.error?.message ?? output?.status ?? job.status;
        throw new Error(`Hedra ${kind} job ${jobId} did not complete: ${reason}`);
      }

      if (kind === "tts") {
        const durationMs = output.duration_ms ?? 0;
        if (durationMs > (MAX_SECONDS + 1) * 1000) {
          throw new Error(`USER:The voice track came out longer than ${MAX_SECONDS} seconds, so the video was skipped to save cost.`);
        }
        if (!output.asset_id) throw new Error("Voice job returned no asset id");
        const audioId = await ctx.storage.store(await download(output.url));
        await ctx.runMutation(internal.pipeline.advance, {
          id,
          status: "animating",
          audioId,
          ttsAssetId: output.asset_id,
          durationMs: durationMs || undefined,
          addCostUsd: job.cost ?? undefined,
          note: `Voice ready (${(durationMs / 1000).toFixed(1)}s)`,
        });
        await startVideo(ctx, id, output.asset_id, durationMs || MAX_SECONDS * 1000);
      } else {
        const videoId = await ctx.storage.store(await download(output.url));
        await ctx.runMutation(internal.pipeline.advance, {
          id,
          status: "done",
          videoId,
          durationMs: output.duration_ms ?? s.durationMs,
          addCostUsd: job.cost ?? undefined,
          note: "Video ready",
        });
      }
    } catch (err) {
      await failWith(ctx, id, err, `poll-${kind}`);
    }
  },
});

// Lets the CLI check the wallet without exposing the key: npx convex run pipeline:balance
export const balance = internalAction({
  args: {},
  handler: async () => {
    if (isMockMode()) return { mock: true };
    return await getBalance();
  },
});

// Diagnostic: which GitHub limits does this deployment see? npx convex run pipeline:githubLimits
export const githubLimits = internalAction({
  args: {},
  handler: async () => {
    const res = await fetch("https://api.github.com/rate_limit", { headers: { "User-Agent": "standup-avatar" } });
    const body = await res.json();
    return { core: body.resources?.core, search: body.resources?.search };
  },
});
