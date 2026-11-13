import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, "..");
const relayDir = path.resolve(rootDir, "server/relay");

// Ensure Go binary location is in PATH if not already accessible
const env = { ...process.env };
if (process.platform === "win32") {
  const isGoInPath = spawnSync("where.exe", ["go"], { stdio: "ignore" }).status === 0;
  if (!isGoInPath) {
    const candidatePaths = [
      "C:\\Program Files\\Go\\bin",
      "C:\\Go\\bin",
      path.join(process.env.USERPROFILE || "", "go", "bin"),
      path.join(process.env.LOCALAPPDATA || "", "Programs", "Go", "bin"),
    ];
    for (const p of candidatePaths) {
      if (fs.existsSync(path.join(p, "go.exe"))) {
        env.PATH = `${p};${env.PATH || ""}`;
        break;
      }
    }
  }

  if (!env.CARGO_TARGET_DIR) {
    env.CARGO_TARGET_DIR = path.join(process.env.TEMP || "C:\\temp", "cargo-target");
  }
}

function runCommand(label, cmd, args, cwd) {
  console.log(`\n========================================`);
  console.log(`[${label}] Running: ${cmd} ${args.join(" ")} (in ${path.relative(rootDir, cwd) || "."})`);
  console.log(`========================================\n`);

  const res = spawnSync(cmd, args, {
    cwd,
    stdio: "inherit",
    shell: true,
    env,
  });

  if (res.status !== 0) {
    console.error(`\n❌ [${label}] Failed with exit code ${res.status}`);
    process.exit(res.status ?? 1);
  }
  console.log(`\n✅ [${label}] Passed!\n`);
}

console.log("\n🚀 Running Halo Monorepo Workspace Test Suite...\n");

// 1. Rust Cryptographic Core Workspace
runCommand("Rust halo-core", "cargo", ["test"], rootDir);

// 2. Go Signaling Relay Module
runCommand("Go Signaling Relay", "go", ["test", "./server/relay/..."], rootDir);

// 3. Post-Quantum Wasm Core TypeScript Bindings (@halo/core)
runCommand("@halo/core Wasm Bindings", "pnpm", ["--filter", "@halo/core", "test"], rootDir);

// 4. Next.js 15 Web Application
runCommand("Next.js Web App", "pnpm", ["--filter", "web", "test"], rootDir);

console.log("========================================");
console.log("🎉 All workspace tests passed successfully!");
console.log("========================================\n");
