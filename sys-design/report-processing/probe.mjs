import { createHash, randomUUID } from "node:crypto";
import { performance } from "node:perf_hooks";
import { setTimeout as sleep } from "node:timers/promises";
import chalk from "chalk";

const BASE_URL = `http://127.0.0.1:${process.env.PORT || 4321}`;
const EXPORT_COUNT = Number(process.argv[2] ?? 3);
const MODE = process.argv[3] ?? "direct";
const IDLE_CHECKS = 10;
const BUSY_CHECKS = 100;
const CHECK_INTERVAL_MS = 10;
const TARGET_MS = 5;
const ms = (n) => `${n.toFixed(1)} ms`;

function stats(times) {
  const sorted = [...times].sort((a, b) => a - b);
  return { p95: sorted[Math.ceil(sorted.length * 0.95) - 1], max: sorted.at(-1) };
}

async function healthCheck() {
  const start = performance.now();
  const res = await fetch(`${BASE_URL}/health`);
  const body = await res.json();
  if (!res.ok || !body.ok) throw new Error("Health check failed");
  return performance.now() - start;
}

async function waitForReport(id) {
  const url = `${BASE_URL}/jobs/${id}`;
  const start = await fetch(url, { method: "POST" });
  if (!start.ok) throw new Error(`Job submission failed: HTTP ${start.status}`);
  const accepted = await start.json();
  if (accepted.id !== id) throw new Error("Wrong job reference");

  // Each run has a deadline so a broken job cannot hang the probe forever.
  const deadline = performance.now() + 60_000;
  while (performance.now() < deadline) {
    const res = await fetch(url);
    if (!res.ok) throw new Error(`Job status failed: HTTP ${res.status}`);
    const job = await res.json();
    if (job.status === "completed") return `${url}/download`;
    if (job.status === "failed") throw new Error(`Job ${id} failed`);
    await sleep(50);
  }
  throw new Error(`Job ${id} timed out`);
}

async function downloadReport() {
  const start = performance.now();
  const url = MODE === "jobs"
    ? await waitForReport(randomUUID())
    : `${BASE_URL}/reports/export`;
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Export failed: HTTP ${res.status}`);
  const content = Buffer.from(await res.arrayBuffer());
  const duration = performance.now() - start;
  const hash = createHash("sha256").update(content).digest("hex");
  if (hash !== res.headers.get("x-report-sha256")) throw new Error("Checksum mismatch");
  return { duration, hash };
}

async function runBusyChecks(isBusy) {
  const pending = [];
  let overlapping = 0;
  for (let i = 0; i < BUSY_CHECKS; i++) {
    await sleep(CHECK_INTERVAL_MS);
    if (isBusy()) overlapping++;
    const req = healthCheck();
    req.catch(() => {});
    pending.push(req);
  }
  return { times: await Promise.all(pending), overlapping };
}

async function main() {
  if (!Number.isSafeInteger(EXPORT_COUNT) || EXPORT_COUNT < 1 || !["direct", "jobs"].includes(MODE)) {
    throw new Error("Usage: node probe.mjs 50 [direct|jobs]");
  }
  await healthCheck();
  const idleTimes = [];
  for (let i = 0; i < IDLE_CHECKS; i++) idleTimes.push(await healthCheck());

  let active = EXPORT_COUNT;
  const [reports, busy] = await Promise.all([
    Promise.all(Array.from({ length: EXPORT_COUNT }, () => downloadReport().finally(() => active--))),
    runBusyChecks(() => active > 0),
  ]);
  const idleStats = stats(idleTimes);
  const busyStats = stats(busy.times);
  const reportTimes = reports.map((report) => report.duration);
  const underTarget = busy.times.filter((time) => time < TARGET_MS).length;
  const sameData = reports.every((report) => report.hash === reports[0].hash);
  if (!sameData) throw new Error("Reports contain different data");

  console.log(chalk.bold.cyan(`\nPerformance Check (${EXPORT_COUNT} concurrent ${MODE} exports)`));
  console.log(`  Health (idle)  : p95 ${ms(idleStats.p95)} | max ${ms(idleStats.max)}`);
  console.log(`  Health (busy)  : p95 ${ms(busyStats.p95)} | max ${ms(busyStats.max)}`);
  console.log(`  Under 5 ms     : ${underTarget}/${BUSY_CHECKS} health checks`);
  console.log(`  Overlap        : ${busy.overlapping}/${BUSY_CHECKS} started before all exports finished`);
  const pass = underTarget >= 95 && busy.overlapping === BUSY_CHECKS;
  console.log(`  Target         : ${pass ? chalk.green("Met") : chalk.yellow("Not demonstrated")}`);
  console.log(`  Exports (${reports.length}/${EXPORT_COUNT}) : ${ms(Math.min(...reportTimes))} – ${ms(Math.max(...reportTimes))} ${chalk.green("✓ checksums ok")}`);
  console.log(`  Report SHA-256 : ${reports[0].hash}\n`);
}

main().catch((err) => {
  console.error(chalk.red(`\nFailed: ${err.message}`));
  process.exitCode = 1;
});
