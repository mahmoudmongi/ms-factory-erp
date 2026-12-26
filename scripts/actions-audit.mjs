import { execFileSync } from "node:child_process";
import { readFileSync, readdirSync, appendFileSync } from "node:fs";

// Actions are pinned to commit SHAs, so nothing updates them by itself — and this
// repository does not use pull requests to do it. This report is the reminder:
// it resolves each pinned action's major tag upstream and lists what moved.
const files = readdirSync(".github/workflows").filter(name => name.endsWith(".yml") || name.endsWith(".yaml"));
const pins = new Map();
for (const file of files) {
  for (const line of readFileSync(`.github/workflows/${file}`, "utf8").split("\n")) {
    const match = /uses:\s*([\w.-]+\/[\w.-]+)@([0-9a-f]{40})\s*#\s*(\S+)/.exec(line);
    if (match) pins.set(`${match[1]}@${match[2]}`, { repo: match[1], sha: match[2], label: match[3] });
  }
}

const rows = [];
for (const pin of pins.values()) {
  const major = pin.label.replace(/^v?(\d+).*$/, "v$1");
  let head = "";
  try {
    const out = execFileSync("git", ["ls-remote", `https://github.com/${pin.repo}`,
      `refs/tags/${major}`, `refs/tags/${major}^{}`, `refs/tags/${pin.label}`, `refs/heads/${major}`], { encoding: "utf8" });
    const refs = new Map(out.trim().split("\n").filter(Boolean).map(line => line.split("\t").reverse()));
    head = refs.get(`refs/tags/${major}^{}`) ?? refs.get(`refs/tags/${major}`) ?? refs.get(`refs/tags/${pin.label}`) ?? refs.get(`refs/heads/${major}`) ?? "";
  } catch {
    head = "";
  }
  const state = !head ? "unknown" : head === pin.sha ? "current" : "UPDATE AVAILABLE";
  rows.push(`| ${pin.repo} | ${pin.label} | ${pin.sha.slice(0, 7)} | ${state} |`);
}

const table = ["| action | pinned | commit | state |", "| --- | --- | --- | --- |", ...rows].join("\n");
console.log(table);
if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${table}\n`);
const stale = rows.filter(row => row.endsWith("UPDATE AVAILABLE"));
if (stale.length) {
  console.error(`\n${stale.length} action(s) have a newer release on their major tag. Update the pins deliberately and review the diff.`);
  process.exit(1);
}
