import { createHash } from "node:crypto";
import { performance } from "node:perf_hooks";
import { setTimeout as sleep } from "node:timers/promises";
import chalk from "chalk";

const BASE_URL = `http://127.0.0.1:${process.env.PORT || 4321}`;
const EXPORT_COUNT = Number(process.argv[2] ?? 3);
const IDLE_CHECKS = 10;
const BUSY_CHECKS = 20;
const CHECK_INTERVAL_MS = 30;

const ms = (n) => `${n.toFixed(1)} ms`;

function stats(times) {
  const sorted = [...times].sort((a, b) => a - b);
  return {
    p95: sorted[Math.ceil(sorted.length * 0.95) - 1],
    max: sorted.at(-1),
  };
}

async function healthCheck() {
  const start = performance.now();
  const res = await fetch(`${BASE_URL}/health`);
  const body = await res.json();
  if (!res.ok || !body.ok) throw new Error("Health check failed");
  return performance.now() - start;
}

async function downloadReport() {
  const start = performance.now();
  const res = await fetch(`${BASE_URL}/reports/export`);
  if (!res.ok) throw new Error(`Export failed: HTTP ${res.status}`);

  const content = Buffer.from(await res.arrayBuffer());
  const duration = performance.now() - start;
  const hash = createHash("sha256").update(content).digest("hex");

  if (hash !== res.headers.get("x-report-sha256")) {
    throw new Error("Checksum mismatch");
  }
  return duration;
}

async function runBusyChecks() {
  const pending = [];
  for (let i = 0; i < BUSY_CHECKS; i++) {
    await sleep(CHECK_INTERVAL_MS);
    const req = healthCheck();
    req.catch(() => {});
    pending.push(req);
  }
  return Promise.all(pending);
}

async function main() {
  if (!Number.isSafeInteger(EXPORT_COUNT) || EXPORT_COUNT < 1) {
    throw new Error("Pass a positive number of exports, e.g. node probe.mjs 10");
  }

  // 1. Warm up & measure idle baseline
  await healthCheck();
  const idleTimes = [];
  for (let i = 0; i < IDLE_CHECKS; i++) idleTimes.push(await healthCheck());

  // 2. Run concurrent exports alongside staggered health checks
  const [reportTimes, busyTimes] = await Promise.all([
    Promise.all(Array.from({ length: EXPORT_COUNT }, downloadReport)),
    runBusyChecks(),
  ]);

  const idle = stats(idleTimes);
  const busy = stats(busyTimes);
  const reports = stats(reportTimes);
  const fastestReport = Math.min(...reportTimes);

  // 3. Print concise summary
  console.log(chalk.bold.cyan(`\nPerformance Check (${EXPORT_COUNT} concurrent exports)`));
  console.log(`  Health (idle)  : p95 ${chalk.green(ms(idle.p95))} | max ${ms(idle.max)}`);
  console.log(`  Health (busy)  : p95 ${chalk.yellow(ms(busy.p95))} | max ${ms(busy.max)}`);
  console.log(
    `  Exports (${EXPORT_COUNT}/${EXPORT_COUNT}) : ${ms(fastestReport)} – ${ms(reports.max)} ${chalk.green("✓ checksums ok")}\n`
  );
}

main().catch((err) => {
  console.error(chalk.red(`\nFailed: ${err.message}`));
  process.exitCode = 1;
});