// Minimal client for the Hedra v3 API (https://www.hedra.com/docs/llms.txt).
// Server side only: the key lives in the HEDRA_API_KEY environment variable of the Convex deployment.

export const HEDRA_API = "https://api.hedra.com/v3";
export const CHAT_MODEL = "glm-5.3-flash";
export const TTS_MODEL = "elevenlabs-flash-v2";
export const VIDEO_MODEL = "omnihuman-15";
export const IMAGE_MODEL = "flux2-klein-9b";
/** Omnihuman 1.5 list price at 720p, used only as a fallback when an estimate is unavailable. */
export const VIDEO_USD_PER_SECOND = 0.16;

export class HedraError extends Error {
  constructor(
    message: string,
    public status: number,
    public code: string,
    public retryable = false,
  ) {
    super(message);
  }
}

export type JobOutput = {
  status: string;
  asset_id: string | null;
  url: string | null;
  content_type: string | null;
  duration_ms: number | null;
};

export type JobResult = {
  job_id: string;
  status: "IN_QUEUE" | "IN_PROGRESS" | "COMPLETED" | "FAILED" | string;
  outputs?: JobOutput[];
  error?: { code?: string; message?: string } | null;
  cost?: number | null;
};

export function isMockMode(): boolean {
  return process.env.HEDRA_MOCK === "1" || !process.env.HEDRA_API_KEY;
}

function authHeader(): Record<string, string> {
  const key = process.env.HEDRA_API_KEY;
  if (!key) throw new HedraError("Hedra is not configured on this deployment.", 500, "NOT_CONFIGURED");
  return { Authorization: `Key ${key}` };
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const res = await fetch(`${HEDRA_API}${path}`, {
    ...init,
    headers: { ...authHeader(), ...(init.headers as Record<string, string> | undefined) },
  });
  const text = await res.text();
  let body: any = null;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    body = null;
  }
  if (!res.ok) {
    const err = body?.error ?? {};
    const code = err.code ?? (res.status === 402 ? "INSUFFICIENT_BALANCE" : `HTTP_${res.status}`);
    throw new HedraError(err.message ?? `Hedra returned ${res.status}`, res.status, code, Boolean(err.retryable));
  }
  return body as T;
}

const json = (body: unknown): RequestInit => ({
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify(body),
});

export async function getBalance(): Promise<{ balance: number; currency: string }> {
  return request("/balance");
}

export async function estimate(model: string, input: Record<string, unknown>): Promise<number> {
  const r = await request<{ cost: number }>(`/models/${model}/estimate`, json({ input }));
  return r.cost;
}

export async function submit(
  model: string,
  input: Record<string, unknown>,
  idempotencyKey: string,
): Promise<{ job_id: string }> {
  return request(`/models/${model}`, json({ input, idempotency_key: idempotencyKey }));
}

export async function getJob(jobId: string): Promise<JobResult> {
  return request(`/jobs/${encodeURIComponent(jobId)}`);
}

export async function uploadFile(blob: Blob, filename: string): Promise<string> {
  const form = new FormData();
  form.append("file", blob, filename);
  const r = await request<{ url: string }>("/files", { method: "POST", body: form });
  return r.url;
}

export async function chat(messages: { role: string; content: string }[], maxTokens = 220): Promise<string> {
  const r = await request<any>(
    "/chat/completions",
    json({ model: CHAT_MODEL, messages, max_tokens: maxTokens, temperature: 0.6 }),
  );
  return String(r?.choices?.[0]?.message?.content ?? "");
}

/** Friendly copy for errors a visitor might see. */
export function friendlyHedraMessage(err: unknown): { code: string; message: string } {
  if (err instanceof HedraError) {
    if (err.status === 402 || err.code === "INSUFFICIENT_BALANCE") {
      return {
        code: "INSUFFICIENT_BALANCE",
        message:
          "The demo's Hedra wallet is out of funds right now, so no new videos can be made. The gallery still works. Please check back later.",
      };
    }
    if (err.status === 429) return { code: "HEDRA_RATE_LIMITED", message: "Hedra is busy right now. Please try again in a minute." };
    return { code: err.code, message: `The video service returned an error (${err.code}).` };
  }
  return { code: "UNKNOWN", message: "Something went wrong while making this standup." };
}
