import { ConvexError, v } from "convex/values";
import { HOUR, MINUTE, RateLimiter } from "@convex-dev/rate-limiter";
import { components, internal } from "./_generated/api";
import { mutation, query, type QueryCtx } from "./_generated/server";
import type { Doc } from "./_generated/dataModel";
import { USERNAME_PATTERN } from "./lib/github";
import { VOICE_IDS } from "./lib/presets";
import { isMockMode } from "./lib/hedra";

// Guard rails so strangers cannot drain the Hedra wallet.
export const rateLimiter = new RateLimiter(components.rateLimiter, {
  // Each browser session can start two standups an hour.
  perSession: { kind: "token bucket", rate: 2, period: HOUR, capacity: 2 },
  // Across everyone, at most three new standups every ten minutes.
  globalBurst: { kind: "fixed window", rate: 3, period: 10 * MINUTE },
  // Avatar uploads per session.
  uploads: { kind: "token bucket", rate: 5, period: HOUR, capacity: 3 },
});

const ACTIVE: Doc<"standups">["status"][] = ["queued", "fetching", "writing", "voicing", "animating"];
const MAX_ACTIVE = 2;

export function dailyCap(): number {
  const n = Number(process.env.DAILY_CAP ?? "5");
  return Number.isFinite(n) && n >= 0 ? n : 5;
}

export function utcDay(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}

function validDate(date: string, now: number): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return false;
  const t = Date.parse(`${date}T00:00:00Z`);
  if (Number.isNaN(t)) return false;
  return t <= now + 36 * HOUR && t >= now - 366 * 24 * HOUR;
}

export const create = mutation({
  args: {
    username: v.string(),
    date: v.string(),
    sessionId: v.string(),
    avatarSlug: v.optional(v.string()),
    uploadedImageId: v.optional(v.id("_storage")),
    voiceId: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const now = Date.now();
    const username = args.username.trim().replace(/^@/, "");
    if (!USERNAME_PATTERN.test(username)) throw new ConvexError("That does not look like a GitHub username.");
    if (!validDate(args.date, now)) throw new ConvexError("Please pick a date within the last year.");
    if (args.sessionId.length < 8 || args.sessionId.length > 80) throw new ConvexError("Invalid session.");
    if (process.env.GENERATION_ENABLED === "0") throw new ConvexError("New standups are paused right now. The gallery still works.");

    // Avatar and voice.
    let avatarId: Doc<"avatars">["_id"] | undefined;
    let voiceId: string;
    if (args.uploadedImageId) {
      const meta = await ctx.db.system.get(args.uploadedImageId);
      if (!meta) throw new ConvexError("The uploaded photo was not found. Please upload it again.");
      if (meta.size > 5_000_000) throw new ConvexError("Please use a photo under 5 MB.");
      if (meta.contentType && !/^image\/(png|jpe?g|webp)$/.test(meta.contentType)) {
        throw new ConvexError("Please upload a PNG, JPEG or WebP photo.");
      }
      voiceId = args.voiceId && VOICE_IDS.includes(args.voiceId) ? args.voiceId : VOICE_IDS[0]!;
    } else {
      const avatar = await ctx.db
        .query("avatars")
        .withIndex("by_slug", (q) => q.eq("slug", args.avatarSlug ?? "ada"))
        .unique();
      if (!avatar) throw new ConvexError("Please pick an avatar.");
      if (!avatar.imageId) throw new ConvexError("That avatar is still being prepared. Please pick another one.");
      avatarId = avatar._id;
      voiceId = args.voiceId && VOICE_IDS.includes(args.voiceId) ? args.voiceId : avatar.voiceId;
    }

    // Wallet protection: concurrency, daily cap, then rate limits (which roll back if we throw).
    let active = 0;
    for (const status of ACTIVE) {
      active += (await ctx.db.query("standups").withIndex("by_status", (q) => q.eq("status", status)).take(MAX_ACTIVE)).length;
    }
    if (active >= MAX_ACTIVE) throw new ConvexError("A couple of standups are being made right now. Please try again in a minute.");

    const day = utcDay(now);
    const usage = await ctx.db.query("usage").withIndex("by_day", (q) => q.eq("day", day)).unique();
    const cap = dailyCap();
    if ((usage?.started ?? 0) >= cap) {
      throw new ConvexError(`Today's limit of ${cap} new standups has been reached. The gallery still works, and the limit resets at midnight UTC.`);
    }
    const session = await rateLimiter.limit(ctx, "perSession", { key: args.sessionId });
    if (!session.ok) throw new ConvexError(`You have made a few standups already. Try again in ${Math.ceil(session.retryAfter / MINUTE)} minutes.`);
    const burst = await rateLimiter.limit(ctx, "globalBurst");
    if (!burst.ok) throw new ConvexError(`Lots of standups are being made. Try again in ${Math.ceil(burst.retryAfter / MINUTE)} minutes.`);

    if (usage) await ctx.db.patch("usage", usage._id, { started: usage.started + 1 });
    else await ctx.db.insert("usage", { day, started: 1, spentUsd: 0 });

    const id = await ctx.db.insert("standups", {
      username,
      date: args.date,
      avatarId,
      uploadedImageId: args.uploadedImageId,
      voiceId,
      sessionId: args.sessionId,
      status: "queued",
      timeline: [{ status: "queued", at: now }],
      mock: isMockMode(),
      public: true,
    });
    await ctx.scheduler.runAfter(0, internal.pipeline.start, { id });
    return id;
  },
});

export const generateUploadUrl = mutation({
  args: { sessionId: v.string() },
  handler: async (ctx, { sessionId }) => {
    const ok = await rateLimiter.limit(ctx, "uploads", { key: sessionId });
    if (!ok.ok) throw new ConvexError("Too many uploads. Please wait a few minutes.");
    return await ctx.storage.generateUploadUrl();
  },
});

async function publicView(ctx: QueryCtx, s: Doc<"standups">) {
  const avatar = s.avatarId ? await ctx.db.get("avatars", s.avatarId) : null;
  const imageId = s.uploadedImageId ?? avatar?.imageId;
  return {
    _id: s._id,
    _creationTime: s._creationTime,
    username: s.username,
    githubAvatarUrl: s.githubAvatarUrl ?? null,
    date: s.date,
    status: s.status,
    timeline: s.timeline,
    summary: s.summary ?? null,
    script: s.script ?? null,
    mock: s.mock,
    errorCode: s.errorCode ?? null,
    errorMessage: s.errorMessage ?? null,
    durationMs: s.durationMs ?? null,
    costUsd: s.costUsd ?? null,
    avatarName: avatar?.name ?? "Custom photo",
    imageUrl: imageId ? await ctx.storage.getUrl(imageId) : null,
    videoUrl: s.videoId ? await ctx.storage.getUrl(s.videoId) : null,
    audioUrl: s.audioId ? await ctx.storage.getUrl(s.audioId) : null,
  };
}

export const get = query({
  args: { id: v.id("standups") },
  handler: async (ctx, { id }) => {
    const s = await ctx.db.get("standups", id);
    return s ? await publicView(ctx, s) : null;
  },
});

export const gallery = query({
  args: {},
  handler: async (ctx) => {
    const done = await ctx.db
      .query("standups")
      .withIndex("by_public_and_status", (q) => q.eq("public", true).eq("status", "done"))
      .order("desc")
      .take(12);
    return await Promise.all(done.map((s) => publicView(ctx, s)));
  },
});

export const quota = query({
  args: { day: v.string() },
  handler: async (ctx, { day }) => {
    const usage = await ctx.db.query("usage").withIndex("by_day", (q) => q.eq("day", day)).unique();
    const cap = dailyCap();
    return {
      cap,
      started: usage?.started ?? 0,
      remaining: Math.max(0, cap - (usage?.started ?? 0)),
      paused: process.env.GENERATION_ENABLED === "0",
      mock: isMockMode(),
    };
  },
});
