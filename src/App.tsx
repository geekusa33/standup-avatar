import { useEffect, useMemo, useState, type FormEvent } from "react";
import { useMutation, useQuery } from "convex/react";
import { ConvexError } from "convex/values";
import * as Sentry from "@sentry/react";
import { api } from "../convex/_generated/api";
import type { Id } from "../convex/_generated/dataModel";

const STEPS = [
  { key: "fetching", label: "Fetching commits" },
  { key: "writing", label: "Writing script" },
  { key: "voicing", label: "Voicing" },
  { key: "animating", label: "Animating" },
  { key: "done", label: "Done" },
] as const;

function localDate(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function sessionId(): string {
  const k = "standup-avatar-session";
  let s = localStorage.getItem(k);
  if (!s) {
    s = crypto.randomUUID();
    localStorage.setItem(k, s);
  }
  return s;
}

function readHash(): Id<"standups"> | null {
  const m = window.location.hash.match(/^#\/s\/([a-z0-9]+)$/i);
  return m ? (m[1] as Id<"standups">) : null;
}

function errorText(err: unknown): string {
  if (err instanceof ConvexError) return String(err.data);
  Sentry.captureException(err);
  return "Something went wrong. Please try again.";
}

export default function App() {
  const [currentId, setCurrentId] = useState<Id<"standups"> | null>(readHash());
  useEffect(() => {
    const onHash = () => setCurrentId(readHash());
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);

  const open = (id: Id<"standups"> | null) => {
    window.location.hash = id ? `/s/${id}` : "";
    setCurrentId(id);
    window.scrollTo({ top: 0, behavior: "smooth" });
  };

  return (
    <div className="page">
      <header className="masthead">
        <a className="brand" href="#" onClick={(e) => { e.preventDefault(); open(null); }}>
          <span className="dot" /> Standup Avatar
        </a>
        <p className="tagline">Type a GitHub username. Get a 20-second talking standup made from their public commits.</p>
      </header>

      {currentId ? <StandupView id={currentId} onNew={() => open(null)} /> : <CreateForm onCreated={open} />}

      <Gallery onOpen={open} />

      <footer className="foot">
        <p>
          Built for <a href="https://buildbreak.sh" target="_blank" rel="noreferrer">Build Break</a> with Convex and Hedra.
          Only public GitHub data is used. Videos are AI generated.{" "}
          <a href="https://github.com/geekusa33/standup-avatar" target="_blank" rel="noreferrer">Source on GitHub</a>.
        </p>
      </footer>
    </div>
  );
}

function CreateForm({ onCreated }: { onCreated: (id: Id<"standups">) => void }) {
  const avatars = useQuery(api.avatars.list);
  const voices = useQuery(api.avatars.voices);
  const quota = useQuery(api.standups.quota, { day: new Date().toISOString().slice(0, 10) });
  const create = useMutation(api.standups.create);
  const generateUploadUrl = useMutation(api.standups.generateUploadUrl);

  const [username, setUsername] = useState("");
  const [date, setDate] = useState(localDate());
  const [avatarSlug, setAvatarSlug] = useState("ada");
  const [upload, setUpload] = useState<File | null>(null);
  const [voiceId, setVoiceId] = useState<string>("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const preview = useMemo(() => (upload ? URL.createObjectURL(upload) : null), [upload]);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      let uploadedImageId: Id<"_storage"> | undefined;
      if (upload) {
        if (upload.size > 5_000_000) throw new ConvexError("Please use a photo under 5 MB.");
        const url = await generateUploadUrl({ sessionId: sessionId() });
        const res = await fetch(url, { method: "POST", headers: { "Content-Type": upload.type }, body: upload });
        if (!res.ok) throw new ConvexError("The photo upload failed. Please try again.");
        uploadedImageId = (await res.json()).storageId;
      }
      const id = await create({
        username,
        date,
        sessionId: sessionId(),
        avatarSlug: uploadedImageId ? undefined : avatarSlug,
        uploadedImageId,
        voiceId: voiceId || undefined,
      });
      onCreated(id);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="card create" onSubmit={submit}>
      <div className="row">
        <label className="field grow">
          <span>GitHub username</span>
          <input
            required
            value={username}
            onChange={(e) => setUsername(e.target.value)}
            placeholder="e.g. waynesutton"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            maxLength={39}
          />
        </label>
        <label className="field">
          <span>Standup date</span>
          <input type="date" value={date} max={localDate()} onChange={(e) => setDate(e.target.value)} />
        </label>
      </div>

      <fieldset className="avatars">
        <legend>Who gives the standup?</legend>
        <div className="avatar-grid">
          {(avatars ?? []).map((a) => (
            <button
              type="button"
              key={a.slug}
              className={`avatar ${!upload && avatarSlug === a.slug ? "selected" : ""}`}
              onClick={() => { setUpload(null); setAvatarSlug(a.slug); }}
              disabled={!a.imageUrl}
            >
              {a.imageUrl ? <img src={a.imageUrl} alt="" loading="lazy" /> : <div className="ph" />}
              <strong>{a.name}</strong>
              <small>{a.blurb}</small>
            </button>
          ))}
          <label className={`avatar upload ${upload ? "selected" : ""}`}>
            {preview ? <img src={preview} alt="" /> : <div className="ph plus">+</div>}
            <strong>Your photo</strong>
            <small>Front-facing, under 5 MB</small>
            <input type="file" accept="image/png,image/jpeg,image/webp" onChange={(e) => setUpload(e.target.files?.[0] ?? null)} hidden />
          </label>
        </div>
        {upload && (
          <label className="field voice">
            <span>Voice for your photo</span>
            <select value={voiceId} onChange={(e) => setVoiceId(e.target.value)}>
              <option value="">Jessica (default)</option>
              {(voices ?? []).map((v) => (
                <option key={v.id} value={v.id}>{v.name}, {v.description}</option>
              ))}
            </select>
          </label>
        )}
      </fieldset>

      {error && <p className="error" role="alert">{error}</p>}

      <div className="actions">
        <button className="primary" disabled={busy || !username || quota?.paused}>
          {busy ? "Starting…" : "Make my standup"}
        </button>
        {quota && (
          <span className="quota">
            {quota.paused
              ? "New standups are paused. The gallery still works."
              : `${quota.remaining} of ${quota.cap} free standups left today`}
            {quota.mock ? " · mock mode (no video)" : ""}
          </span>
        )}
      </div>
    </form>
  );
}

function StandupView({ id, onNew }: { id: Id<"standups">; onNew: () => void }) {
  const s = useQuery(api.standups.get, { id });
  const [copied, setCopied] = useState(false);
  if (s === undefined) return <div className="card">Loading…</div>;
  if (s === null) return <div className="card">That standup was not found. <button className="link" onClick={onNew}>Make a new one</button></div>;

  const reached = new Set(s.timeline.map((t) => t.status));
  const currentIdx = STEPS.findIndex((st) => st.key === s.status);

  return (
    <section className="card view">
      <div className="view-head">
        <div>
          <h1>@{s.username}</h1>
          <p className="muted">Standup for {s.date} · {s.avatarName}</p>
        </div>
        <div className="view-actions">
          <button className="ghost" onClick={() => { void navigator.clipboard?.writeText(window.location.href); setCopied(true); }}>
            {copied ? "Link copied" : "Share link"}
          </button>
          <button className="ghost" onClick={onNew}>New standup</button>
        </div>
      </div>

      <div className="stage">
        {s.videoUrl ? (
          <video src={s.videoUrl} controls playsInline poster={s.imageUrl ?? undefined} />
        ) : (
          <div className="poster">
            {s.imageUrl && <img src={s.imageUrl} alt="" />}
            {s.status !== "done" && s.status !== "error" && <div className="shimmer">Working on it…</div>}
          </div>
        )}
      </div>
      {!s.videoUrl && s.audioUrl && <audio src={s.audioUrl} controls className="audio" />}

      <ol className="timeline">
        {STEPS.map((st, i) => {
          const entry = [...s.timeline].reverse().find((t) => t.status === st.key);
          const state = s.status === "error" && i === Math.max(currentIdx, 0) ? "" : reached.has(st.key) ? (s.status === st.key && st.key !== "done" ? "active" : "complete") : "";
          return (
            <li key={st.key} className={state}>
              <span className="bullet" />
              <div>
                <strong>{st.label}</strong>
                {entry?.note && <small>{entry.note}</small>}
              </div>
            </li>
          );
        })}
        {s.status === "error" && (
          <li className="failed">
            <span className="bullet" />
            <div>
              <strong>Stopped</strong>
              <small>{s.errorMessage}</small>
            </div>
          </li>
        )}
      </ol>

      {s.script && (
        <div className="script">
          <h2>Script</h2>
          <p>“{s.script}”</p>
        </div>
      )}

      {s.summary && !s.summary.empty && (
        <details className="activity">
          <summary>What the script was based on ({s.summary.commitCount} commits, {s.summary.prCount} pull requests, {s.summary.windowLabel})</summary>
          <ul>
            {[...s.summary.yesterday.map((r) => ({ ...r, when: s.summary!.windowLabel === "the past week" ? "Past week" : "Yesterday" })), ...s.summary.today.map((r) => ({ ...r, when: "Today" }))].map((r) => (
              <li key={`${r.when}-${r.repo}`}><b>{r.when} · {r.repo}</b> ({r.commitCount}): {r.highlights.join("; ")}</li>
            ))}
            {s.summary.pullRequests.map((p) => (
              <li key={`pr-${p.repo}-${p.title}`}><b>PR · {p.repo}</b>: {p.title} ({p.status})</li>
            ))}
          </ul>
        </details>
      )}
      {s.mock && s.status === "done" && <p className="muted small">Mock mode: the voice and video steps were skipped on this deployment.</p>}
    </section>
  );
}

function Gallery({ onOpen }: { onOpen: (id: Id<"standups">) => void }) {
  const items = useQuery(api.standups.gallery);
  if (!items || items.length === 0) return null;
  return (
    <section className="gallery">
      <h2>Recent standups</h2>
      <div className="gallery-grid">
        {items.map((s) => (
          <button key={s._id} className="tile" onClick={() => onOpen(s._id)}>
            <div className="thumb">
              {s.imageUrl && <img src={s.imageUrl} alt="" loading="lazy" />}
              {s.videoUrl && <span className="play">▶</span>}
            </div>
            <strong>@{s.username}</strong>
            <small>{s.date} · {s.avatarName}</small>
          </button>
        ))}
      </div>
    </section>
  );
}
