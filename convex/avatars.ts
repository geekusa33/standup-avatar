// Preset avatars. Images are generated once with a cheap Hedra image model (Flux.2 klein, about 1 cent each)
// and kept in Convex file storage. Run: npx convex run avatars:seed '{"force": false}'
import { v } from "convex/values";
import { internal } from "./_generated/api";
import { internalAction, internalMutation, query } from "./_generated/server";
import { isPresetSlug, PRESETS, VOICES } from "./lib/presets";
import { IMAGE_MODEL, estimate, getJob, isMockMode, submit } from "./lib/hedra";

export const list = query({
  args: {},
  handler: async (ctx) => {
    const rows = (await ctx.db.query("avatars").take(20)).filter((a) => isPresetSlug(a.slug));
    rows.sort((a, b) => a.order - b.order);
    return await Promise.all(
      rows.map(async (a) => ({
        slug: a.slug,
        name: a.name,
        blurb: a.blurb,
        voiceId: a.voiceId,
        voiceName: a.voiceName,
        imageUrl: a.imageId ? await ctx.storage.getUrl(a.imageId) : null,
      })),
    );
  },
});

export const voices = query({
  args: {},
  handler: async () => VOICES.map((v) => ({ id: v.id, name: v.name, description: v.description })),
});

export const upsert = internalMutation({
  args: {
    slug: v.string(),
    imageId: v.optional(v.id("_storage")),
    source: v.union(v.literal("hedra"), v.literal("placeholder")),
  },
  handler: async (ctx, { slug, imageId, source }) => {
    const preset = PRESETS.find((p) => p.slug === slug);
    if (!preset) throw new Error(`Unknown preset ${slug}`);
    const existing = await ctx.db.query("avatars").withIndex("by_slug", (q) => q.eq("slug", slug)).unique();
    const fields = {
      slug,
      name: preset.name,
      blurb: preset.blurb,
      voiceId: preset.voiceId,
      voiceName: preset.voiceName,
      prompt: preset.prompt,
      order: preset.order,
      source,
      ...(imageId ? { imageId } : {}),
    };
    if (existing) {
      if (imageId && existing.imageId && existing.imageId !== imageId) await ctx.storage.delete(existing.imageId);
      await ctx.db.patch("avatars", existing._id, fields);
    } else {
      await ctx.db.insert("avatars", fields);
    }
  },
});

export const sources = internalMutation({
  args: {},
  handler: async (ctx) => {
    const rows = await ctx.db.query("avatars").take(20);
    return Object.fromEntries(rows.map((r) => [r.slug, r.imageId ? r.source : "missing"]));
  },
});

/** For staging placeholder images from the CLI before the Hedra wallet is funded. */
export const uploadUrl = internalMutation({
  args: {},
  handler: async (ctx) => ctx.storage.generateUploadUrl(),
});

export const seed = internalAction({
  args: { force: v.optional(v.boolean()) },
  handler: async (ctx, { force }) => {
    const current: Record<string, string> = await ctx.runMutation(internal.avatars.sources, {});
    const results: Record<string, string> = {};
    for (const preset of PRESETS) {
      if (!force && current[preset.slug] === "hedra") {
        results[preset.slug] = "kept";
        continue;
      }
      if (isMockMode()) {
        await ctx.runMutation(internal.avatars.upsert, { slug: preset.slug, source: "placeholder" });
        results[preset.slug] = "mock: no image";
        continue;
      }
      const input = { prompt: preset.prompt, aspect_ratio: "16:9", output_format: "jpeg", num_inference_steps: 12 };
      const cost = await estimate(IMAGE_MODEL, input);
      if (cost > 0.05) throw new Error(`Image estimate too high: ${cost}`);
      const ack = await submit(IMAGE_MODEL, input, `avatar-${preset.slug}-${force ? Date.now() : "v1"}`);
      let url: string | null = null;
      for (let i = 0; i < 45 && !url; i++) {
        await new Promise((r) => setTimeout(r, 2000));
        const job = await getJob(ack.job_id);
        if (job.status === "FAILED") throw new Error(`Avatar ${preset.slug} failed: ${job.error?.message}`);
        if (job.status === "COMPLETED") url = job.outputs?.[0]?.url ?? null;
      }
      if (!url) throw new Error(`Avatar ${preset.slug} timed out`);
      const blob = await (await fetch(url)).blob();
      const imageId = await ctx.storage.store(blob);
      await ctx.runMutation(internal.avatars.upsert, { slug: preset.slug, imageId, source: "hedra" });
      results[preset.slug] = `generated ($${cost.toFixed(3)})`;
    }
    return results;
  },
});
