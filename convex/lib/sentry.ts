// Tiny server-side error reporter for Sentry, using the envelope endpoint so no SDK is needed
// inside the Convex runtime. Reads SENTRY_DSN from the deployment environment; no-op without it.

export async function reportToSentry(error: unknown, context: Record<string, string | number | boolean | null> = {}): Promise<void> {
  const dsn = process.env.SENTRY_DSN;
  if (!dsn) return;
  try {
    const url = new URL(dsn);
    const publicKey = url.username;
    const projectId = url.pathname.replace(/\//g, "");
    const endpoint = `${url.protocol}//${url.host}/api/${projectId}/envelope/`;
    const eventId = crypto.randomUUID().replace(/-/g, "");
    const err = error instanceof Error ? error : new Error(String(error));
    const event = {
      event_id: eventId,
      timestamp: Date.now() / 1000,
      platform: "javascript",
      level: "error",
      logger: "convex",
      environment: process.env.SENTRY_ENVIRONMENT ?? "production",
      tags: { runtime: "convex", ...Object.fromEntries(Object.entries(context).map(([k, v]) => [k, String(v)])) },
      exception: { values: [{ type: err.name, value: err.message, stacktrace: undefined }] },
    };
    const envelope =
      JSON.stringify({ event_id: eventId, sent_at: new Date().toISOString(), dsn }) +
      "\n" +
      JSON.stringify({ type: "event" }) +
      "\n" +
      JSON.stringify(event);
    await fetch(endpoint, {
      method: "POST",
      headers: {
        "Content-Type": "application/x-sentry-envelope",
        "X-Sentry-Auth": `Sentry sentry_version=7, sentry_key=${publicKey}, sentry_client=standup-avatar/1.0`,
      },
      body: envelope,
    });
  } catch {
    // Never let error reporting break the pipeline.
  }
}
