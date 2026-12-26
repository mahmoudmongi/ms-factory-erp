import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";

// A floating tag (@v4) is a moving target: whoever controls the action repo can
// rewrite what our CI executes. Every external action must be pinned to a full
// commit SHA with the human-readable version next to it.
const SHA = /^[0-9a-f]{40}$/;
const files = readdirSync(".github/workflows").filter(name => name.endsWith(".yml") || name.endsWith(".yaml"));
assert.ok(files.length >= 20, "expected the workflow set");

const problems = [];
let pinned = 0;
for (const file of files) {
  const lines = readFileSync(`.github/workflows/${file}`, "utf8").split("\n");
  for (const [index, line] of lines.entries()) {
    const match = /^\s*-?\s*uses:\s*(\S+)(.*)$/.exec(line);
    if (!match) continue;
    const [, ref, rest] = match;
    if (ref.startsWith("./") || ref.startsWith("docker://")) continue;
    const at = ref.lastIndexOf("@");
    const version = at === -1 ? "" : ref.slice(at + 1);
    if (!SHA.test(version)) {
      problems.push(`${file}:${index + 1} ${ref} is not pinned to a commit SHA`);
      continue;
    }
    if (!/#\s*v?\d/.test(rest)) problems.push(`${file}:${index + 1} ${ref} needs a '# vN' comment for updates`);
    pinned += 1;
  }
}
assert.deepEqual(problems, [], problems.join("\n"));
console.log(`Workflow pinning: ${pinned} action reference(s) pinned to commit SHAs across ${files.length} workflows.`);
