/// <reference types="vite/client" />
import rateLimiter from "@convex-dev/rate-limiter/test";
import { convexTest } from "convex-test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api, internal } from "../convex/_generated/api";
import { PRESETS } from "../convex/lib/presets";
import { summarizeActivity } from "../convex/lib/summarize";
import schema from "../convex/schema";
import * as standups from "../convex/standups";

const modules = import.meta.glob("../convex/**/*.ts");
const input = { username: "octo", date: "2026-12-27", sessionId: "local-test" };

function setup() {
  const t = convexTest(schema, modules);
  rateLimiter.register(t);
  return t;
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-12-27T12:00:00Z"));
  vi.stubEnv("HEDRA_MOCK", "1");
  vi.stubEnv("GENERATION_ENABLED", "1");
  vi.stubEnv("DAILY_CAP", "3");
  vi.stubGlobal("fetch", vi.fn(() => { throw new Error("Unexpected network request"); }));
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("preset-only standups", () => {
  it("does not expose a public photo upload mutation", () => {
    expect(standups).not.toHaveProperty("generateUploadUrl");
  });

  it("rejects old photo requests before writing usage, a standup or a scheduled job", async () => {
    const t = setup();
    const uploadedImageId = await t.run((ctx) => ctx.storage.store(new Blob(["fixture"], { type: "image/png" })));
    await t.mutation(internal.avatars.upsert, { slug: "ada", imageId: uploadedImageId, source: "placeholder" });
    for (const args of [{ ...input, uploadedImageId }, { ...input, avatarSlug: "ada", uploadedImageId }]) {
      await expect(t.mutation(api.standups.create, args)).rejects.toThrow(/uploadedImageId/);
    }
    await t.run(async (ctx) => {
      expect(await ctx.db.query("usage").first()).toBeNull();
      expect(await ctx.db.query("standups").first()).toBeNull();
      expect(await ctx.db.system.query("_scheduled_functions").first()).toBeNull();
    });
    expect(fetch).not.toHaveBeenCalled();
  });

  it("excludes non-preset rows from both the picker and generation", async () => {
    const t = setup();
    await t.run(async (ctx) => {
      const imageId = await ctx.storage.store(new Blob(["fixture"]));
      await ctx.db.insert("avatars", { ...PRESETS[0], slug: "other", imageId, source: "placeholder" });
    });
    expect(await t.query(api.avatars.list, {})).toEqual([]);
    await expect(t.mutation(api.standups.create, { ...input, avatarSlug: "other" })).rejects.toThrow(/preset/);
  });

  it("leaves existing videos accessible while new standups are paused", async () => {
    const t = setup();
    const id = await t.run(async (ctx) => {
      const videoId = await ctx.storage.store(new Blob(["video"], { type: "video/mp4" }));
      return ctx.db.insert("standups", {
        ...input, videoId, voiceId: PRESETS[0].voiceId, status: "done", public: true, mock: false, timeline: [],
      });
    });
    vi.stubEnv("GENERATION_ENABLED", "0");
    await expect(t.mutation(api.standups.create, { ...input, avatarSlug: "ada" })).rejects.toThrow(/paused/);
    const detail = await t.query(api.standups.get, { id });
    expect(detail?.videoUrl).toEqual(expect.any(String));
    expect(await t.query(api.standups.gallery, {})).toEqual([detail]);
  });

  it.each(PRESETS)("runs $name through the mock pipeline and gallery offline", async (preset) => {
    const t = setup();
    const imageId = await t.run((ctx) => ctx.storage.store(new Blob(["preset"])));
    await t.mutation(internal.avatars.upsert, { slug: preset.slug, imageId, source: "placeholder" });
    await t.mutation(internal.pipeline.writeCache, {
      key: input.username + ":" + input.date,
      summary: summarizeActivity(input.username, input.date, [], []),
    });
    const id = await t.mutation(api.standups.create, { ...input, avatarSlug: preset.slug });
    await t.finishAllScheduledFunctions(() => vi.runAllTimers());
    const row = await t.run((ctx) => ctx.db.get("standups", id));
    expect(row).toMatchObject({ status: "done", voiceId: preset.voiceId, mock: true });
    expect(row).not.toHaveProperty("uploadedImageId");
    const detail = await t.query(api.standups.get, { id });
    expect(detail).toMatchObject({ avatarName: preset.name, imageUrl: expect.any(String) });
    expect(await t.query(api.standups.gallery, {})).toEqual([detail]);
    expect(fetch).not.toHaveBeenCalled();
  });
});
