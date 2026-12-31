// Preset avatars and the ElevenLabs voices (served through Hedra) that go with them.
// Voice ids come from GET /v3/models/elevenlabs-flash-v2/voices (premade voices, no extra library rate).

export const VOICES = [
  { id: "voice_84ebb574-9bc8-4f10-8a40-daed8a009931", name: "Jessica", description: "American, expressive" },
  { id: "voice_749ab338-4458-4283-a853-2a7d3b524dce", name: "Chris", description: "American, casual" },
  { id: "voice_f490ae89-946e-41ac-850f-eb79bda4eacc", name: "Tara", description: "Indian English, conversational" },
  { id: "voice_efc47bbc-c30c-429a-b2e3-6b0a7c30bfb5", name: "Will", description: "American, friendly" },
] as const;

export const VOICE_IDS: readonly string[] = VOICES.map((v) => v.id);

const STYLE =
  "head and shoulders portrait, facing the camera, centered with space around the head, soft studio light, plain softly blurred home office background, friendly neutral expression, mouth closed, 16:9 frame, photorealistic";

export const PRESETS = [
  {
    slug: "ada",
    name: "Ada",
    blurb: "Backend engineer, coffee in hand",
    voiceId: VOICES[0].id,
    voiceName: VOICES[0].name,
    prompt: `A woman software engineer in her thirties with curly dark hair and a denim shirt, ${STYLE}`,
    order: 1,
  },
  {
    slug: "marcus",
    name: "Marcus",
    blurb: "Full-stack dev, hoodie and headphones",
    voiceId: VOICES[1].id,
    voiceName: VOICES[1].name,
    prompt: `A bearded man software developer in his forties wearing a grey hoodie with headphones around his neck, ${STYLE}`,
    order: 2,
  },
  {
    slug: "priya",
    name: "Priya",
    blurb: "Data engineer, calm and precise",
    voiceId: VOICES[2].id,
    voiceName: VOICES[2].name,
    prompt: `A South Asian woman data engineer in her late twenties with glasses and a navy blazer, ${STYLE}`,
    order: 3,
  },
  {
    slug: "bolt",
    name: "Bolt",
    blurb: "A friendly robot who ships daily",
    voiceId: VOICES[3].id,
    voiceName: VOICES[3].name,
    prompt: `A friendly humanoid robot with a smooth white face plate, expressive eyes and a visible mouth, ${STYLE}`,
    order: 4,
  },
] as const;

export function isPresetSlug(slug: string): boolean {
  return PRESETS.some((preset) => preset.slug === slug);
}
