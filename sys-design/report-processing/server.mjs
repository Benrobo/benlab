import { createServer } from "node:http";
import { createHash } from "node:crypto";
import { gzipSync } from "node:zlib";
import { performance } from "node:perf_hooks";

const PORT = Number(process.env.PORT || 4321);
const ROW_COUNT = Number(process.env.REPORT_ROWS || 180_000);
const REGIONS = ["North", "South", "East", "West"];
const CATEGORIES = ["Food", "Office", "Travel", "Utilities", "Equipment"];
const FIRST_TRANSACTION_TIME = 1764547200000; // 1 December 2025, UTC

// ---------- Report data ----------

// Start with the same seed so every server restart produces the same report.
let seed = 42;

function nextRandomNumber() {
  seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
  return seed;
}

function makeTransaction(index) {
  return {
    id: index + 1,
    accountId: `account-${nextRandomNumber() % 5000}`,
    reference: `${nextRandomNumber().toString(16)}-${nextRandomNumber().toString(16)}`,
    region: REGIONS[nextRandomNumber() % REGIONS.length],
    category: CATEGORIES[nextRandomNumber() % CATEGORIES.length],
    amountCents: nextRandomNumber() % 500_000,
    currency: "USD",
    createdAt: new Date(FIRST_TRANSACTION_TIME + index * 1000).toISOString(),
    status: "settled",
  };
}

// Create the sample transaction data once, before the server accepts requests.
function makeReport() {
  const rows = [];
  for (let index = 0; index < ROW_COUNT; index++) {
    rows.push(makeTransaction(index));
  }
  return Buffer.from(JSON.stringify({ rowCount: rows.length, rows }));
}

const report = makeReport();
// A fingerprint of the original report lets the client verify the downloaded data.
const checksum = createHash("sha256").update(report).digest("hex");

// ---------- Report work ----------

// Compress on every request, using the synchronous version of gzip.
function compressReport() {
  return gzipSync(report);
}

// ---------- Responses ----------

function sendJson(response, status, body) {
  response.writeHead(status, { "content-type": "application/json" });
  response.end(JSON.stringify(body));
}

function sendReport(response, compressedReport) {
  response.writeHead(200, {
    "content-type": "application/json",
    "content-encoding": "gzip",
    "x-report-sha256": checksum,
  });
  response.end(compressedReport);
}

function sendMethodNotAllowed(response) {
  sendJson(response, 405, { error: "Method not allowed" });
}

// ---------- Routes ----------

function handleHealth(request, response) {
  if (request.method !== "GET") {
    return sendMethodNotAllowed(response);
  }
  sendJson(response, 200, { ok: true });
}

function handleExport(request, response) {
  if (request.method !== "GET") {
    return sendMethodNotAllowed(response);
  }

  const started = performance.now();
  const compressedReport = compressReport();
  sendReport(response, compressedReport);
  console.log(`Export compressed in ${Math.round(performance.now() - started)} ms`);
}

// Each route checks its own method, so a new route can accept PUT or POST
// without changing the others.
function handleRequest(request, response) {
  const path = new URL(request.url, "http://localhost").pathname;

  if (path === "/health") {
    return handleHealth(request, response);
  }

  if (path === "/reports/export") {
    return handleExport(request, response);
  }

  sendJson(response, 404, { error: "Not found" });
}

// ---------- Server ----------

const server = createServer(async (request, response) => {
  try {
    await handleRequest(request, response);
  } catch (error) {
    console.error(error);
    if (!response.headersSent) {
      sendJson(response, 500, { error: "Something went wrong" });
    }
  }
});

server.listen(PORT, "127.0.0.1", () => {
  const sizeInMb = (report.length / 1_000_000).toFixed(1);
  console.log(`Report service: http://127.0.0.1:${PORT}`);
  console.log(`Ready to export ${ROW_COUNT.toLocaleString("en-US")} sample transactions (${sizeInMb} MB before compression).`);
});
