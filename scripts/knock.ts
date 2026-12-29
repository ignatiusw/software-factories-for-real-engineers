import { spawnSync } from "node:child_process";
import { existsSync, readdirSync } from "node:fs";
import path from "node:path";
import { confirm, isCancel } from "@clack/prompts";

// Sends the files in knock/ to Knock. Run by a person, through
// `npm run knock:push` and `npm run knock:promote`. See docs/knock.md.

// Run with npx rather than installed, because it brings hundreds of packages
// that nothing else needs.
const KNOCK_CLI = "@knocklabs/cli@1.8.3";

const root = path.resolve(import.meta.dirname, "..");

function runKnock(args: string[]) {
  const { status, error } = spawnSync("npx", ["--yes", KNOCK_CLI, ...args], {
    cwd: root,
    stdio: "inherit",
  });
  if (error) throw error;
  if (status !== 0) {
    console.error(`\nStopped: \`knock ${args[0]}\` failed.`);
    process.exit(status ?? 1);
  }
}

function push() {
  runKnock([
    "push",
    "--environment=development",
    "--commit",
    "--commit-message=Push from the repo",
  ]);
}

const keysIn = (folder: string) => {
  const full = path.join(root, "knock", folder);
  return existsSync(full)
    ? readdirSync(full, { withFileTypes: true })
        .filter((entry) => entry.isDirectory())
        .map((entry) => entry.name)
    : [];
};

/**
 * `knock commit promote` would take everything in the account that is waiting,
 * so this names our files one at a time. What a workflow uses goes first.
 */
async function promote(dryRun: boolean) {
  const resources = [
    ...keysIn("partials").map((id) => ({ type: "partial", id })),
    ...keysIn("layouts").map((id) => ({ type: "email_layout", id })),
    ...keysIn("workflows").map((id) => ({ type: "workflow", id })),
  ];

  console.log("From Knock's Development environment to Production:");
  for (const { type, id } of resources) console.log(`  ${type} ${id}`);

  if (!dryRun) {
    const agreed = await confirm({
      message: "Promote these? People get the new versions straight away.",
      initialValue: false,
    });
    if (isCancel(agreed) || !agreed) {
      console.log("Nothing was promoted.");
      return;
    }
  }

  for (const { type, id } of resources) {
    runKnock([
      "mapi",
      "/commits/promote",
      "--method=PUT",
      "--param=to_environment=production",
      `--param=resource_type=${type}`,
      `--param=resource_id=${id}`,
      dryRun ? "--dry-run" : "--force",
    ]);
  }
}

const [command, ...options] = process.argv.slice(2);

if (!process.env.KNOCK_SERVICE_TOKEN) {
  console.error("KNOCK_SERVICE_TOKEN is missing. See docs/knock.md.");
  process.exit(1);
}

if (command === "push" && options.length === 0) {
  push();
} else if (
  command === "promote" &&
  options.every((option) => option === "--dry-run")
) {
  await promote(options.length > 0);
} else {
  console.error("Usage: scripts/knock.ts push | promote [--dry-run]");
  process.exit(1);
}
