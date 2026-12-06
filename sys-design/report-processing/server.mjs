import { createServer } from "node:http";
import { createHash } from "node:crypto";
import { gzipSync } from "node:zlib";
import { performance } from "node:perf_hooks";

const port = Number(process.env.PORT || 4321);
const rowCount = Number(process.env.REPORT_ROWS || 180_000);
const regions = ["North", "South", "East", "West"];
const categories = ["Food", "Office", "Travel", "Utilities", "Equipment"];
// Start with the same seed so every server restart produces the same report.
let seed = 42;

function nextRandomNumber() {
  seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
  return seed;
}

// Create the sample transaction data once, before the server accepts requests.
function makeReport() {
  const rows = Array.from({ length: rowCount }, (_, index) => ({
    id: index + 1,
    accountId: `account-${nextRandomNumber() % 5000}`,
    reference: `${nextRandomNumber().toString(16)}-${nextRandomNumber().toString(16)}`,
    region: regions[nextRandomNumber() % regions.length],
    category: categories[nextRandomNumber() % categories.length],
    amountCents: nextRandomNumber() % 500_000,
    currency: "USD",
    createdAt: new Date(1764547200000 + index * 1000).toISOString(),
    status: "settled",
  }));
  return Buffer.from(JSON.stringify({ rowCount: rows.length, rows }));
}

const report = makeReport();
// A fingerprint of the original report lets the client verify the downloaded data.
const checksum = createHash("sha256").update(report).digest("hex");

const server = createServer(async (request, response) => {
  if (request.method !== "GET") {
    response.writeHead(405).end();
    return;
  }

  if (request.url === "/health") {
    response.writeHead(200, { "content-type": "application/json" });
    response.end(JSON.stringify({ ok: true }));
    return;
  }

  if (request.url === "/reports/export") {
    const started = performance.now();
    // Compress on every request, using the synchronous version of gzip.
    const compressed = gzipSync(report);

    response.writeHead(200, {
      "content-type": "application/json",
      "content-encoding": "gzip",
      "x-report-sha256": checksum,
    });
    response.end(compressed);
    console.log(`Export compressed in ${Math.round(performance.now() - started)} ms`);
    return;
  }

  response.writeHead(404).end();
});

server.listen(port, "127.0.0.1", () => {
  console.log(`Report service: http://127.0.0.1:${port}`);
  console.log(`Ready to export ${rowCount.toLocaleString("en-US")} sample transactions (${(report.length / 1_000_000).toFixed(1)} MB before compression).`);
});
