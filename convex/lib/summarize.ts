// Pure helpers that turn raw GitHub activity into a short, standup-friendly summary.
// No Convex imports here so the logic can be unit tested with Vitest.

export type RawCommit = {
  repo: string; // "owner/name"
  message: string;
  date: string; // ISO timestamp
  sha?: string;
};

export type RawPullRequest = {
  repo: string;
  number: number;
  title: string;
  state: "open" | "closed";
  merged: boolean;
  date: string; // ISO timestamp of last update
};

export type DayBucket = "yesterday" | "today" | "earlier";

export type RepoSummary = {
  repo: string;
  commitCount: number;
  highlights: string[];
};

export type PullRequestSummary = {
  repo: string;
  title: string;
  status: "merged" | "open" | "closed";
};

export type ActivitySummary = {
  username: string;
  date: string; // YYYY-MM-DD the standup is "for"
  windowLabel: "yesterday and today" | "the past week";
  commitCount: number;
  prCount: number;
  yesterday: RepoSummary[];
  today: RepoSummary[];
  pullRequests: PullRequestSummary[];
  empty: boolean;
};

const CONVENTIONAL_PREFIX =
  /^(feat|fix|chore|docs|style|refactor|perf|test|tests|build|ci|revert)(\([^)]*\))?!?:\s*/i;
const MERGE_COMMIT = /^(merge (pull request|branch|remote-tracking branch)|merged? )/i;
const NOISE = /^(wip|typo|fix typo|update readme(\.md)?|bump version|lint|format(ting)?|\.)$/i;

/** First line of a commit message, without conventional prefixes, trimmed to a readable length. */
export function cleanCommitMessage(message: string, maxLength = 90): string | null {
  const firstLine = (message ?? "").split(/\r?\n/)[0] ?? "";
  let text = firstLine.replace(/\s+/g, " ").trim();
  if (!text || MERGE_COMMIT.test(text)) return null;
  text = text.replace(CONVENTIONAL_PREFIX, "");
  // Strip issue references like "(#123)" and trailing punctuation.
  text = text.replace(/\s*\(#\d+\)\s*$/g, "").replace(/[.\s]+$/g, "").trim();
  // Drop anything that looks like a URL; it reads badly out loud.
  text = text.replace(/https?:\/\/\S+/g, "").replace(/\s+/g, " ").trim();
  if (!text || NOISE.test(text)) return null;
  if (text.length > maxLength) {
    text = text.slice(0, maxLength - 1).replace(/\s+\S*$/, "") + "…";
  }
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/** Shift a YYYY-MM-DD date by a number of days (UTC calendar arithmetic). */
export function shiftDate(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** Which standup bucket an ISO timestamp falls in, relative to the standup date (UTC days). */
export function bucketFor(iso: string, standupDate: string): DayBucket {
  const day = iso.slice(0, 10);
  if (day === standupDate) return "today";
  if (day === shiftDate(standupDate, -1)) return "yesterday";
  return "earlier";
}

function shortRepo(repo: string, username: string): string {
  const [owner, name] = repo.split("/");
  if (!name) return repo;
  return owner?.toLowerCase() === username.toLowerCase() ? name : repo;
}

function summarizeRepos(
  commits: RawCommit[],
  username: string,
  maxRepos: number,
  maxHighlights: number,
): RepoSummary[] {
  const byRepo = new Map<string, { count: number; seen: Set<string>; highlights: string[] }>();
  // Newest first so highlights favour recent work.
  const sorted = [...commits].sort((a, b) => b.date.localeCompare(a.date));
  for (const c of sorted) {
    const key = shortRepo(c.repo, username);
    const entry = byRepo.get(key) ?? { count: 0, seen: new Set<string>(), highlights: [] };
    entry.count += 1;
    const cleaned = cleanCommitMessage(c.message);
    if (cleaned && !entry.seen.has(cleaned.toLowerCase()) && entry.highlights.length < maxHighlights) {
      entry.seen.add(cleaned.toLowerCase());
      entry.highlights.push(cleaned);
    }
    byRepo.set(key, entry);
  }
  return [...byRepo.entries()]
    .sort((a, b) => b[1].count - a[1].count)
    .slice(0, maxRepos)
    .map(([repo, e]) => ({ repo, commitCount: e.count, highlights: e.highlights }));
}

export function summarizeActivity(
  username: string,
  date: string,
  commits: RawCommit[],
  pullRequests: RawPullRequest[],
  options: { maxRepos?: number; maxHighlights?: number; maxPRs?: number } = {},
): ActivitySummary {
  const maxRepos = options.maxRepos ?? 3;
  const maxHighlights = options.maxHighlights ?? 3;
  const maxPRs = options.maxPRs ?? 4;

  // De-duplicate commits by sha (the search API can return the same commit for forks).
  const seen = new Set<string>();
  const unique = commits.filter((c) => {
    const k = c.sha ?? `${c.repo}:${c.message}:${c.date}`;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });

  const recent = unique.filter((c) => bucketFor(c.date, date) !== "earlier");
  const useWeek = recent.length === 0 && pullRequests.filter((p) => bucketFor(p.date, date) !== "earlier").length === 0;

  const todayCommits = useWeek ? [] : unique.filter((c) => bucketFor(c.date, date) === "today");
  const yesterdayCommits = useWeek ? unique : unique.filter((c) => bucketFor(c.date, date) === "yesterday");

  const prs = [...pullRequests]
    .filter((p) => (useWeek ? true : bucketFor(p.date, date) !== "earlier"))
    .sort((a, b) => b.date.localeCompare(a.date))
    .slice(0, maxPRs)
    .map((p) => ({
      repo: shortRepo(p.repo, username),
      title: cleanCommitMessage(p.title) ?? p.title.trim(),
      status: (p.merged ? "merged" : p.state) as PullRequestSummary["status"],
    }));

  const yesterday = summarizeRepos(yesterdayCommits, username, maxRepos, maxHighlights);
  const today = summarizeRepos(todayCommits, username, maxRepos, maxHighlights);
  const commitCount = todayCommits.length + yesterdayCommits.length;

  return {
    username,
    date,
    windowLabel: useWeek ? "the past week" : "yesterday and today",
    commitCount,
    prCount: prs.length,
    yesterday,
    today,
    pullRequests: prs,
    empty: commitCount === 0 && prs.length === 0,
  };
}

/** Compact plain-text bullets for the LLM prompt and the UI. */
export function activityToBullets(summary: ActivitySummary): string[] {
  const lines: string[] = [];
  const earlierLabel = summary.windowLabel === "the past week" ? "Past week" : "Yesterday";
  for (const r of summary.yesterday) {
    lines.push(`${earlierLabel} · ${r.repo} (${r.commitCount} commit${r.commitCount === 1 ? "" : "s"}): ${r.highlights.join("; ") || "small changes"}`);
  }
  for (const r of summary.today) {
    lines.push(`Today · ${r.repo} (${r.commitCount} commit${r.commitCount === 1 ? "" : "s"}): ${r.highlights.join("; ") || "small changes"}`);
  }
  for (const p of summary.pullRequests) {
    lines.push(`Pull request · ${p.repo}: "${p.title}" (${p.status})`);
  }
  return lines;
}
