import { execFileSync } from "node:child_process";
import { appendFileSync } from "node:fs";

// CI only runs `npm audit` when something is pushed, so a quiet month means nobody
// looks at the dependency tree. This report runs on a schedule instead and fails on
// a high or critical advisory, so the problem shows up without a push.
function run(args) {
  try {
    return execFileSync("npm", args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
  } catch (error) {
    return error.stdout ?? "";
  }
}

const audit = JSON.parse(run(["audit", "--json"]) || "{}");
const counts = audit.metadata?.vulnerabilities ?? {};
const advisories = Object.values(audit.vulnerabilities ?? {})
  .filter(entry => entry.severity === "high" || entry.severity === "critical")
  .map(entry => ({ name: entry.name, severity: entry.severity, via: entry.fixAvailable ? `fix: ${JSON.stringify(entry.fixAvailable)}` : "no fix yet" }));

const outdatedRaw = run(["outdated", "--json"]);
const outdated = outdatedRaw.trim() ? Object.entries(JSON.parse(outdatedRaw)) : [];

const lines = [
  "## Dependencies",
  "",
  `audit: critical ${counts.critical ?? 0} · high ${counts.high ?? 0} · moderate ${counts.moderate ?? 0} · low ${counts.low ?? 0}`,
  "",
];
if (advisories.length) {
  lines.push("### Needs action", "", "| package | severity | status |", "| --- | --- | --- |",
    ...advisories.map(item => `| ${item.name} | ${item.severity} | ${item.via} |`), "");
} else {
  lines.push("No high or critical advisory.", "");
}
if (outdated.length) {
  lines.push("### Behind the latest release", "", "| package | current | wanted | latest |", "| --- | --- | --- | --- |",
    ...outdated.map(([name, info]) => `| ${name} | ${info.current ?? "-"} | ${info.wanted ?? "-"} | ${info.latest ?? "-"} |`), "");
} else {
  lines.push("Every direct dependency is on its latest release.", "");
}

const table = lines.join("\n");
console.log(table);
if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${table}\n`);
if (advisories.length) {
  console.error(`${advisories.length} high/critical advisory(ies) in the installed tree. Plan an upgrade.`);
  process.exit(1);
}
