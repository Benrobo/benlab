import { createHash } from "node:crypto";
import { performance } from "node:perf_hooks";
import { setTimeout as sleep } from "node:timers/promises";
import chalk from "chalk";
import Table from "cli-table3";

const baseUrl = `http://127.0.0.1:${process.env.PORT || 4321}`;
const exportCount = Number(process.argv[2] ?? 3);
const idleCheckCount = 10;
const busyCheckCount = 20;
const checkIntervalMs = 30;

async function measureHealthRequest() {
  const startedAt = performance.now();
  const response = await fetch(`${baseUrl}/health`);
  const body = await response.json();

  if (!response.ok || !body.ok) {
    throw new Error("Health request failed");
  }

  return performance.now() - startedAt;
}

async function downloadReport() {
  const startedAt = performance.now();
  const response = await fetch(`${baseUrl}/reports/export`);

  if (!response.ok) {
    throw new Error(`Report download failed: HTTP ${response.status}`);
  }

  // Node's fetch automatically decompresses the gzip response.
  const content = Buffer.from(await response.arrayBuffer());
  const durationMs = performance.now() - startedAt;
  const checksum = createHash("sha256").update(content).digest("hex");

  if (checksum !== response.headers.get("x-report-sha256")) {
    throw new Error("Report contents do not match the server checksum");
  }

  return { durationMs, checksum };
}

function summarize(times) {
  const sorted = [...times].sort((a, b) => a - b);
  // The 95th percentile is the value at the 95% position in sorted results.
  const index = Math.ceil(sorted.length * 0.95) - 1;

  return {
    p95: sorted[index],
    max: sorted.at(-1),
  };
}

function milliseconds(value) {
  return `${value.toFixed(1)} ms`;
}

async function measureIdle() {
  const times = [];
  for (let i = 0; i < idleCheckCount; i++) {
    times.push(await measureHealthRequest());
  }
  return times;
}

async function measureDuringExports() {
  const requests = [];
  // Start checks 30 ms apart; do not wait for the previous request to finish.
  for (let i = 0; i < busyCheckCount; i++) {
    await sleep(checkIntervalMs);
    const request = measureHealthRequest();
    // Attach a rejection handler immediately, then still report errors below.
    request.catch(() => {});
    requests.push(request);
  }
  return Promise.all(requests);
}

async function main() {
  if (!Number.isSafeInteger(exportCount) || exportCount < 1) {
    throw new Error("Provide a positive number of report requests, e.g. node probe.mjs 3");
  }

  console.log(chalk.bold.cyan("\n  REPORT PROCESSING · PERFORMANCE CHECK"));
  console.log(chalk.dim(`  Server: ${baseUrl} | Concurrent exports: ${exportCount}\n`));

  console.log(chalk.bold("1. Measure normal server response time"));
  console.log(`   Sending ${idleCheckCount} lightweight GET /health requests without report traffic.\n`);
  await measureHealthRequest(); // Warm up the connection before recording timings.
  const idle = await measureIdle();

  console.log(chalk.bold("2. Export reports while other requests are arriving"));
  console.log(`   Starting ${exportCount} GET /reports/export requests together.`);
  console.log(`   Starting ${busyCheckCount} health checks, ${checkIntervalMs} ms apart, to see whether the server stays responsive.\n`);

  const [reports, busy] = await Promise.all([
    Promise.all(Array.from({ length: exportCount }, downloadReport)),
    measureDuringExports(),
  ]);

  const idleStats = summarize(idle);
  const busyStats = summarize(busy);
  const healthTable = new Table({
    head: ["Server health checks", "Requests", "p95", "Slowest"],
    style: { head: ["cyan"], border: ["gray"] },
  });
  healthTable.push(
    ["No report exports", idle.length, milliseconds(idleStats.p95), milliseconds(idleStats.max)],
    ["During report exports", busy.length, milliseconds(busyStats.p95), milliseconds(busyStats.max)]
  );

  console.log(chalk.bold("3. How responsive was the server?"));
  console.log(healthTable.toString());
  console.log("   p95: about 95% of the measured requests finished within this time.");
  console.log("   Slowest: the longest wait for a single health response.");
  console.log(chalk.dim("   Checks are scheduled during the first 600 ms of the export run; some may finish much later.\n"));

  const exportTable = new Table({
    head: ["Report request", "Download time", "Data check"],
    style: { head: ["cyan"], border: ["gray"] },
  });
  reports.forEach((report, index) => {
    exportTable.push([
      index + 1,
      milliseconds(report.durationMs),
      chalk.green("Passed"),
    ]);
  });

  console.log(chalk.bold("4. Did all reports arrive correctly?"));
  console.log(exportTable.toString());
  console.log(chalk.green(`   ${reports.length}/${exportCount} reports matched the server checksum.`));
  console.log(chalk.dim("   A checksum is a fingerprint of the original report contents."));
  console.log(chalk.dim("   Download time includes receiving and decompressing the response.\n"));
}

main().catch((error) => {
  console.error(chalk.red(`\nCheck failed: ${error.message}`));
  process.exitCode = 1;
});
