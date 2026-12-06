import { createHash } from "node:crypto";
import { performance } from "node:perf_hooks";
import { setTimeout as sleep } from "node:timers/promises";

const base = `http://127.0.0.1:${process.env.PORT || 4321}`;
const count = Number(process.argv[2] || 3);

async function health() {
  const start = performance.now();
  const response = await fetch(`${base}/health`);
  const body = await response.json();
  if (!response.ok || !body.ok) throw new Error("Health request failed");
  return performance.now() - start;
}

async function exportReport() {
  const start = performance.now();
  const response = await fetch(`${base}/reports/export`);
  if (!response.ok) throw new Error(`Export failed: ${response.status}`);
  const content = Buffer.from(await response.arrayBuffer());
  const hash = createHash("sha256").update(content).digest("hex");
  if (hash !== response.headers.get("x-report-sha256")) {
    throw new Error("Report checksum mismatch");
  }
  return { ms: Math.round(performance.now() - start), hash };
}

function show(label, times) {
  const sorted = [...times].sort((a, b) => a - b);
  const p95 = sorted[Math.ceil(sorted.length * 0.95) - 1];
  console.log(`${label}: p95 ${Math.round(p95)} ms, max ${Math.round(sorted.at(-1))} ms`);
}

await health();
const idle = [];
for (let index = 0; index < 10; index++) idle.push(await health());
show("Idle health", idle);

const exports = Array.from({ length: count }, exportReport);
const checks = [];
for (let index = 0; index < 20; index++) {
  await sleep(30);
  checks.push(health());
}
const [reports, busy] = await Promise.all([Promise.all(exports), Promise.all(checks)]);
show("Health during exports", busy);
console.log(`Export durations: ${reports.map((report) => `${report.ms} ms`).join(", ")}`);
console.log(`Verified ${reports.length} report checksums`);
console.log(`Report SHA-256: ${reports[0].hash}`);
