// Reads a user's public commits and pull requests from the GitHub REST API.
// Works unauthenticated (search API: 10 requests/min per IP). If GITHUB_TOKEN is set
// on the deployment it is sent to raise limits, but it is optional.
import { shiftDate, type RawCommit, type RawPullRequest } from "./summarize";

export class GitHubError extends Error {
  constructor(
    message: string,
    public code: "RATE_LIMITED" | "NOT_FOUND" | "UPSTREAM",
    public retryAfterSeconds?: number,
  ) {
    super(message);
  }
}

export const USERNAME_PATTERN = /^[a-z\d](?:[a-z\d]|-(?=[a-z\d])){0,38}$/i;

function headers(): Record<string, string> {
  const h: Record<string, string> = {
    Accept: "application/vnd.github+json",
    "User-Agent": "standup-avatar (buildbreak hackathon demo)",
    "X-GitHub-Api-Version": "2022-11-28",
  };
  const token = process.env.GITHUB_TOKEN;
  if (token) h.Authorization = `Bearer ${token}`;
  return h;
}

async function getJson(url: string): Promise<any> {
  const res = await fetch(url, { headers: headers() });
  if (res.status === 404 || res.status === 422) {
    throw new GitHubError("That GitHub user was not found.", "NOT_FOUND");
  }
  if (res.status === 403 || res.status === 429) {
    const reset = Number(res.headers.get("x-ratelimit-reset") ?? 0);
    const retryAfter = Number(res.headers.get("retry-after") ?? 0) || (reset ? Math.max(5, reset - Math.floor(Date.now() / 1000)) : 60);
    throw new GitHubError("GitHub is rate limiting public requests right now.", "RATE_LIMITED", retryAfter);
  }
  if (!res.ok) throw new GitHubError(`GitHub returned ${res.status}.`, "UPSTREAM");
  return res.json();
}

export async function assertUserExists(username: string): Promise<{ login: string; avatarUrl: string | null }> {
  const u = await getJson(`https://api.github.com/users/${encodeURIComponent(username)}`);
  return { login: u.login as string, avatarUrl: (u.avatar_url as string) ?? null };
}

/** Commits and PRs from (date - lookbackDays) through date, inclusive, newest first. */
export async function fetchActivity(
  username: string,
  date: string,
  lookbackDays: number,
): Promise<{ commits: RawCommit[]; pullRequests: RawPullRequest[]; avatarUrl: string | null; login: string }> {
  const from = shiftDate(date, -lookbackDays);
  const range = `${from}..${date}`;
  const commitUrl =
    `https://api.github.com/search/commits?q=${encodeURIComponent(`author:${username} author-date:${range}`)}` +
    `&sort=author-date&order=desc&per_page=50`;
  const prUrl =
    `https://api.github.com/search/issues?q=${encodeURIComponent(`author:${username} type:pr updated:${range}`)}` +
    `&sort=updated&order=desc&per_page=20`;

  const [commitData, prData] = await Promise.all([getJson(commitUrl), getJson(prUrl)]);

  const firstAuthor = (commitData.items ?? []).find((i: any) => i.author?.login)?.author;
  const avatarUrl: string | null = firstAuthor?.avatar_url ?? null;
  const login: string = firstAuthor?.login ?? username;

  const commits: RawCommit[] = (commitData.items ?? []).map((item: any) => ({
    repo: item.repository?.full_name ?? "unknown/unknown",
    message: String(item.commit?.message ?? ""),
    date: String(item.commit?.author?.date ?? item.commit?.committer?.date ?? ""),
    sha: item.sha,
  }));

  const pullRequests: RawPullRequest[] = (prData.items ?? []).map((item: any) => ({
    repo: String(item.repository_url ?? "").replace("https://api.github.com/repos/", ""),
    number: item.number,
    title: String(item.title ?? ""),
    state: item.state === "open" ? "open" : "closed",
    merged: Boolean(item.pull_request?.merged_at),
    date: String(item.updated_at ?? item.created_at ?? ""),
  }));

  return { commits, pullRequests, avatarUrl, login };
}
