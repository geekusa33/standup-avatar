import { describe, expect, it } from "vitest";
import {
  activityToBullets,
  bucketFor,
  cleanCommitMessage,
  shiftDate,
  summarizeActivity,
  type RawCommit,
  type RawPullRequest,
} from "../convex/lib/summarize";

const DATE = "2026-12-27";

function commit(repo: string, message: string, date: string, sha?: string): RawCommit {
  return { repo, message, date, sha };
}

describe("cleanCommitMessage", () => {
  it("keeps the first line and strips conventional prefixes", () => {
    expect(cleanCommitMessage("feat(api): add retry to uploads\n\nlong body")).toBe("Add retry to uploads");
    expect(cleanCommitMessage("fix!: handle empty names.")).toBe("Handle empty names");
  });

  it("drops merge commits and noise", () => {
    expect(cleanCommitMessage("Merge pull request #12 from a/b")).toBeNull();
    expect(cleanCommitMessage("Merge branch 'main' into dev")).toBeNull();
    expect(cleanCommitMessage("wip")).toBeNull();
    expect(cleanCommitMessage("   ")).toBeNull();
  });

  it("removes issue refs and urls, and truncates long lines", () => {
    expect(cleanCommitMessage("Speed up search (#431)")).toBe("Speed up search");
    expect(cleanCommitMessage("See https://example.com/x for details")).toBe("See for details");
    const long = cleanCommitMessage("a ".repeat(80), 40)!;
    expect(long.length).toBeLessThanOrEqual(40);
    expect(long.endsWith("…")).toBe(true);
  });
});

describe("dates", () => {
  it("shifts across month and year boundaries", () => {
    expect(shiftDate("2027-01-01", -1)).toBe("2026-12-31");
    expect(shiftDate("2026-02-28", 1)).toBe("2026-03-01");
  });

  it("buckets timestamps relative to the standup date", () => {
    expect(bucketFor("2026-12-27T08:00:00Z", DATE)).toBe("today");
    expect(bucketFor("2026-12-26T23:59:59Z", DATE)).toBe("yesterday");
    expect(bucketFor("2026-12-20T10:00:00Z", DATE)).toBe("earlier");
  });
});

describe("summarizeActivity", () => {
  const commits: RawCommit[] = [
    commit("octo/app", "feat: add login page", "2026-12-26T10:00:00Z", "a1"),
    commit("octo/app", "fix: login redirect loop", "2026-12-26T12:00:00Z", "a2"),
    commit("octo/app", "fix: login redirect loop", "2026-12-26T12:05:00Z", "a3"),
    commit("other/lib", "docs: explain config", "2026-12-26T09:00:00Z", "b1"),
    commit("octo/app", "test: cover auth flow", "2026-12-27T09:00:00Z", "c1"),
    commit("octo/app", "test: cover auth flow", "2026-12-27T09:00:00Z", "c1"), // duplicate sha
    commit("octo/old", "chore: ancient", "2026-12-10T09:00:00Z", "d1"),
  ];
  const prs: RawPullRequest[] = [
    { repo: "octo/app", number: 7, title: "Add login page", state: "closed", merged: true, date: "2026-12-26T15:00:00Z" },
    { repo: "octo/app", number: 9, title: "WIP: auth tests", state: "open", merged: false, date: "2026-12-10T15:00:00Z" },
  ];

  it("splits yesterday and today, dedupes, and shortens own repo names", () => {
    const s = summarizeActivity("octo", DATE, commits, prs);
    expect(s.windowLabel).toBe("yesterday and today");
    expect(s.commitCount).toBe(5); // 4 yesterday + 1 today; duplicate sha and old commit excluded
    expect(s.yesterday[0]).toEqual({
      repo: "app",
      commitCount: 3,
      highlights: ["Login redirect loop", "Add login page"],
    });
    expect(s.yesterday[1]!.repo).toBe("other/lib");
    expect(s.today).toEqual([{ repo: "app", commitCount: 1, highlights: ["Cover auth flow"] }]);
    expect(s.pullRequests).toEqual([{ repo: "app", title: "Add login page", status: "merged" }]);
    expect(s.empty).toBe(false);
  });

  it("falls back to the past week when the last two days are empty", () => {
    const s = summarizeActivity("octo", "2026-12-15", commits.slice(-1), prs.slice(1));
    expect(s.windowLabel).toBe("the past week");
    expect(s.yesterday[0]!.repo).toBe("old");
    expect(s.pullRequests[0]!.status).toBe("open");
  });

  it("reports empty activity", () => {
    const s = summarizeActivity("nobody", DATE, [], []);
    expect(s.empty).toBe(true);
    expect(activityToBullets(s)).toEqual([]);
  });

  it("limits repos and highlights", () => {
    const many: RawCommit[] = Array.from({ length: 12 }, (_, i) =>
      commit(`octo/r${i % 5}`, `change number ${i}`, "2026-12-26T10:00:00Z", `s${i}`),
    );
    const s = summarizeActivity("octo", DATE, many, [], { maxRepos: 2, maxHighlights: 1 });
    expect(s.yesterday).toHaveLength(2);
    expect(s.yesterday.every((r) => r.highlights.length === 1)).toBe(true);
  });

  it("formats bullets", () => {
    const s = summarizeActivity("octo", DATE, commits, prs);
    const bullets = activityToBullets(s);
    expect(bullets[0]).toBe("Yesterday · app (3 commits): Login redirect loop; Add login page");
    expect(bullets).toContain('Pull request · app: "Add login page" (merged)');
  });
});
