// Starts the research chat and publishes its (per-run) URL to the landing page.
//
// The workspace server prints `Research workspace: http://127.0.0.1:<port>/<token>/` and the token
// changes on every start, so the landing page cannot hardcode it. This wrapper reads that line,
// writes public/chat.json for the page to fetch, and keeps the server in the foreground.
import { spawn } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";

const here = dirname(new URL(import.meta.url).pathname);
const root = resolve(here, "..");
const server = resolve(root, "../hsm-wt-market-desk-research/web/market-desk/research/local-workspace-server.mjs");
const out = resolve(root, "public/chat.json");
const port = process.env.RESEARCH_WORKSPACE_PORT || "3050";

const child = spawn(process.execPath, [server], {
    stdio: ["ignore", "pipe", "inherit"],
    env: { ...process.env, RESEARCH_WORKSPACE_PORT: port },
});

let published = false;
child.stdout.setEncoding("utf8");
child.stdout.on("data", (chunk) => {
    process.stdout.write(chunk);
    const m = /Research workspace: (\S+)/.exec(chunk);
    if (m && !published) {
        published = true;
        mkdirSync(dirname(out), { recursive: true });
        writeFileSync(out, JSON.stringify({ url: m[1] }, null, 2) + "\n");
        console.log(`\nlanding page: Open chat → ${m[1]}\n`);
    }
});

for (const sig of ["SIGINT", "SIGTERM"]) process.on(sig, () => child.kill(sig));
child.on("exit", (code) => process.exit(code ?? 0));
