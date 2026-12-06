import { createHash, randomUUID } from "node:crypto";
import { performance } from "node:perf_hooks";
import { setTimeout as sleep } from "node:timers/promises";
import chalk from "chalk";

const BASE_URL = `http://127.0.0.1:${process.env.PORT || 4321}`;
const EXPORT_COUNT = Number(process.argv[2] ?? 3);
const IDLE_CHECKS = 10;
const BUSY_CHECKS = 100;
const CHECK_INTERVAL_MS = 10;
const TARGET_MS = 5;
const MODE = process.argv[3] ?? "direct";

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

async function waitForReport(id) {
  const url = `${BASE_URL}/jobs/${id}`;
  const accepted = await fetch(url, { method: "PUT" });
  if (!accepted.ok) throw new Error(`Job submission failed: HTTP ${accepted.status}`);
  const job = await accepted.json();
  if (job.id !== id) throw new Error("Wrong job reference");

  const deadline = performance.now() + 60_000;
  while (performance.now() < deadline) {
    const res = await fetch(url);
    if (!res.ok) throw new Error(`Job status failed: HTTP ${res.status}`);
    const { status } = await res.json();
    if (status === "completed") return `${url}/download`;
    if (status === "failed") throw new Error(`Job ${id} failed`);
    await sleep(100);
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

  if (hash !== res.headers.get("x-report-sha256")) {
    throw new Error("Checksum mismatch");
  }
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

  // 1. Warm up & measure idle baseline
  await healthCheck();
  const idleTimes = [];
  for (let i = 0; i < IDLE_CHECKS; i++) idleTimes.push(await healthCheck());

  // 2. Run concurrent exports alongside staggered health checks
  let active = EXPORT_COUNT;
  const [downloads, busy] = await Promise.all([
    Promise.all(Array.from({ length: EXPORT_COUNT }, () =>
      downloadReport().finally(() => active--)
    )),
    runBusyChecks(() => active > 0),
  ]);
  const reportTimes = downloads.map(({ duration }) => duration);
  const hash = downloads[0].hash;
  if (!downloads.every((download) => download.hash === hash)) {
    throw new Error("Reports contain different data");
  }

  const idle = stats(idleTimes);
  const busyStats = stats(busy.times);
  const fastChecks = busy.times.filter((time) => time < TARGET_MS).length;
  const met = fastChecks >= 95 && busy.overlapping === BUSY_CHECKS;
  const reports = stats(reportTimes);
  const fastestReport = Math.min(...reportTimes);

  // 3. Print concise summary
  console.log(chalk.bold.cyan(`\nPerformance Check (${EXPORT_COUNT} concurrent ${MODE} exports)`));
  console.log(`  Health (idle)  : p95 ${chalk.green(ms(idle.p95))} | max ${ms(idle.max)}`);
  console.log(`  Health (busy)  : p95 ${chalk.yellow(ms(busyStats.p95))} | max ${ms(busyStats.max)}`);
  console.log(`  Under 5 ms     : ${fastChecks}/${BUSY_CHECKS}`);
  console.log(`  Overlap        : ${busy.overlapping}/${BUSY_CHECKS} started before exports finished`);
  console.log(`  Target         : ${met ? chalk.green("Met") : chalk.yellow("Not demonstrated")}`);
  console.log(
    `  Exports (${EXPORT_COUNT}/${EXPORT_COUNT}) : ${ms(fastestReport)} – ${ms(reports.max)} ${chalk.green("✓ checksums ok")}\n`
  );
  console.log(`  Report SHA-256 : ${hash}\n`);
}

main().catch((err) => {
  console.error(chalk.red(`\nFailed: ${err.message}`));
  process.exitCode = 1;
});
