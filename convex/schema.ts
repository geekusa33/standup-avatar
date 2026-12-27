import { defineSchema, defineTable } from "convex/server";
import { v } from "convex/values";

export const standupStatus = v.union(
  v.literal("queued"),
  v.literal("fetching"),
  v.literal("writing"),
  v.literal("voicing"),
  v.literal("animating"),
  v.literal("done"),
  v.literal("error"),
);

const repoSummary = v.object({ repo: v.string(), commitCount: v.number(), highlights: v.array(v.string()) });

export const activitySummary = v.object({
  username: v.string(),
  date: v.string(),
  windowLabel: v.union(v.literal("yesterday and today"), v.literal("the past week")),
  commitCount: v.number(),
  prCount: v.number(),
  yesterday: v.array(repoSummary),
  today: v.array(repoSummary),
  pullRequests: v.array(
    v.object({ repo: v.string(), title: v.string(), status: v.union(v.literal("merged"), v.literal("open"), v.literal("closed")) }),
  ),
  empty: v.boolean(),
});

export default defineSchema({
  standups: defineTable({
    username: v.string(),
    githubAvatarUrl: v.optional(v.string()),
    date: v.string(),
    avatarId: v.optional(v.id("avatars")),
    uploadedImageId: v.optional(v.id("_storage")),
    voiceId: v.string(),
    sessionId: v.string(),
    status: standupStatus,
    timeline: v.array(v.object({ status: standupStatus, at: v.number(), note: v.optional(v.string()) })),
    summary: v.optional(activitySummary),
    script: v.optional(v.string()),
    audioId: v.optional(v.id("_storage")),
    videoId: v.optional(v.id("_storage")),
    durationMs: v.optional(v.number()),
    ttsJobId: v.optional(v.string()),
    ttsAssetId: v.optional(v.string()),
    videoJobId: v.optional(v.string()),
    estimatedCostUsd: v.optional(v.number()),
    costUsd: v.optional(v.number()),
    mock: v.boolean(),
    errorCode: v.optional(v.string()),
    errorMessage: v.optional(v.string()),
    public: v.boolean(),
  })
    .index("by_status", ["status"])
    .index("by_public_and_status", ["public", "status"]),

  avatars: defineTable({
    slug: v.string(),
    name: v.string(),
    blurb: v.string(),
    voiceId: v.string(),
    voiceName: v.string(),
    prompt: v.string(),
    imageId: v.optional(v.id("_storage")),
    source: v.union(v.literal("hedra"), v.literal("placeholder")),
    order: v.number(),
  }).index("by_slug", ["slug"]),

  // One row per UTC day: how many generations were started and what Hedra charged.
  usage: defineTable({ day: v.string(), started: v.number(), spentUsd: v.number() }).index("by_day", ["day"]),

  // Short-lived cache of GitHub search results so repeat lookups do not burn the public rate limit.
  activityCache: defineTable({
    key: v.string(),
    fetchedAt: v.number(),
    githubAvatarUrl: v.optional(v.string()),
    summary: activitySummary,
  }).index("by_key", ["key"]),
});
