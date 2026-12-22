import { readFile, writeFile, mkdir } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const configPath = resolve(__dirname, "config.json");
const outPath = resolve(__dirname, "data", "github.json");

const token = (process.env.GITHUB_TOKEN || "").trim();
if (!token) {
  console.log("GITHUB_TOKEN is not set. Skipping GitHub GraphQL fetch (renderer will use sample data).");
  process.exit(0);
}

const config = JSON.parse(await readFile(configPath, "utf8"));
const username = config.username;

const query = `
query ($login: String!) {
  user(login: $login) {
    login
    name
    followers {
      totalCount
    }
    repositories(first: 100, ownerAffiliations: OWNER, isFork: false, privacy: PUBLIC, orderBy: { field: STARGAZERS, direction: DESC }) {
      totalCount
      nodes {
        name
        stargazerCount
        languages(first: 10, orderBy: { field: SIZE, direction: DESC }) {
          edges {
            size
            node {
              name
              color
            }
          }
        }
      }
    }
    pullRequests {
      totalCount
    }
    issues {
      totalCount
    }
    contributionsCollection {
      totalCommitContributions
      restrictedContributionsCount
      totalPullRequestContributions
      totalIssueContributions
      totalRepositoryContributions
      contributionCalendar {
        totalContributions
        weeks {
          contributionDays {
            date
            contributionCount
            color
            contributionLevel
          }
        }
      }
    }
  }
}
`;

async function graphql(queryText, variables) {
  const res = await fetch("https://api.github.com/graphql", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${token}`,
      "User-Agent": "ayushtripathi-45-profile-cards",
    },
    body: JSON.stringify({ query: queryText, variables }),
  });

  if (!res.ok) {
    const body = await res.text();
    throw new Error(`GitHub API HTTP ${res.status}: ${body}`);
  }

  const json = await res.json();
  if (json.errors && json.errors.length > 0) {
    throw new Error(`GitHub GraphQL errors: ${JSON.stringify(json.errors)}`);
  }
  return json.data;
}

function computeStreaks(days) {
  const sorted = [...days].sort((a, b) => a.date.localeCompare(b.date));
  let longest = 0;
  let longestStart = null;
  let longestEnd = null;
  let run = 0;
  let runStart = null;

  for (const day of sorted) {
    if (day.contributionCount > 0) {
      if (run === 0) runStart = day.date;
      run += 1;
      if (run > longest) {
        longest = run;
        longestStart = runStart;
        longestEnd = day.date;
      }
    } else {
      run = 0;
      runStart = null;
    }
  }

  // Current streak: walk backwards from the last day (allow today to be 0 if yesterday was active)
  let current = 0;
  let currentStart = null;
  let currentEnd = null;
  let idx = sorted.length - 1;
  if (idx >= 0 && sorted[idx].contributionCount === 0) {
    idx -= 1;
  }
  for (let i = idx; i >= 0; i -= 1) {
    if (sorted[i].contributionCount > 0) {
      if (current === 0) currentEnd = sorted[i].date;
      currentStart = sorted[i].date;
      current += 1;
    } else {
      break;
    }
  }

  return {
    longest: { count: longest, start: longestStart, end: longestEnd },
    current: { count: current, start: currentStart, end: currentEnd },
  };
}

try {
  const data = await graphql(query, { login: username });
  const user = data?.user;
  if (!user) {
    throw new Error(`User "${username}" not found.`);
  }

  const cc = user.contributionsCollection;
  const calendar = cc.contributionCalendar;
  const allDays = calendar.weeks.flatMap((w) => w.contributionDays);
  const streaks = computeStreaks(allDays);

  let stars = 0;
  const langTotals = new Map();
  for (const repo of user.repositories.nodes || []) {
    stars += repo.stargazerCount || 0;
    for (const edge of repo.languages?.edges || []) {
      const name = edge.node.name;
      const color = edge.node.color || "#E1141A";
      const prev = langTotals.get(name) || { name, color, size: 0 };
      prev.size += edge.size;
      langTotals.set(name, prev);
    }
  }

  const languages = [...langTotals.values()].sort((a, b) => b.size - a.size);
  const totalLangSize = languages.reduce((sum, l) => sum + l.size, 0);

  const output = {
    fetchedAt: new Date().toISOString(),
    sample: false,
    username: user.login,
    stats: {
      commits: cc.totalCommitContributions + (cc.restrictedContributionsCount || 0),
      prs: Math.max(cc.totalPullRequestContributions || 0, user.pullRequests?.totalCount || 0),
      issues: Math.max(cc.totalIssueContributions || 0, user.issues?.totalCount || 0),
      stars,
      repos: user.repositories.totalCount || 0,
      followers: user.followers?.totalCount || 0,
      totalContributions: calendar.totalContributions || 0,
    },
    streaks,
    languages: languages.map((l) => ({
      name: l.name,
      color: l.color,
      size: l.size,
      percent: totalLangSize > 0 ? (l.size / totalLangSize) * 100 : 0,
    })),
    calendar: {
      totalContributions: calendar.totalContributions,
      weeks: calendar.weeks,
    },
  };

  await mkdir(dirname(outPath), { recursive: true });
  await writeFile(outPath, JSON.stringify(output, null, 2) + "\n", "utf8");
  console.log(`Saved GitHub data for ${username} to ${outPath}`);
  console.log(
    `Stats: ${output.stats.totalContributions} contribs, ${output.stats.commits} commits, ` +
      `${output.stats.prs} PRs, ${output.stats.issues} issues, ${output.stats.stars} stars, ${output.stats.repos} repos`
  );
} catch (err) {
  console.error("Failed to fetch GitHub data:", err.message);
  process.exit(1);
}
