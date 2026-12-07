#!/usr/bin/env node
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
process.chdir(root);

const flags = new Set(process.argv.slice(2));
const skipInstall = flags.has("--skip-install");
const skipAudit = flags.has("--skip-audit");
const skipEdge = flags.has("--skip-edge-functions");
const npm = process.platform === "win32" ? "npm.cmd" : "npm";

function run(name, command, args) {
  console.log("\n===== " + name + " =====");
  const result = spawnSync(command, args, {
    cwd: root,
    stdio: "inherit",
    shell: process.platform === "win32",
    env: process.env,
  });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    throw new Error(name + " failed (exit code " + String(result.status) + ")");
  }
  console.log("PASS: " + name);
}

const major = Number(process.versions.node.split(".")[0]);
if (major < 20) {
  console.error("Node.js 20+ is required. Current version: " + process.version);
  process.exit(2);
}

console.log("MS Factory ERP local verification");
console.log("Node " + process.version + " | platform " + process.platform);

try {
  if (!skipInstall) run("Clean dependency install", npm, ["ci"]);
  run("Static and workflow regression suite", npm, ["run", "check:all"]);
  if (!skipAudit) run("Dependency security audit", npm, ["audit", "--audit-level=high"]);
  run("TypeScript and production bundle", npm, ["run", "build"]);

  if (!skipEdge) {
    run("Supabase Edge Function dependency install", "deno", ["install", "--config", "supabase/functions/deno.json"]);
    run("Supabase Edge Function typecheck", "deno", [
      "check", "--config", "supabase/functions/deno.json",
      "supabase/functions/admin-create-user/index.ts",
      "supabase/functions/username-login/index.ts",
    ]);
  }

  console.log("\nALL REQUESTED LOCAL CHECKS PASSED");
} catch (error) {
  console.error("\nLOCAL CHECKS FAILED: " + error.message);
  process.exit(1);
}
