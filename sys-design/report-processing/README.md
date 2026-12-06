# Report processing

A small local experiment: can a Node.js API keep responding to ordinary requests while several users export a large transaction report?

The server creates 180,000 sample transactions at startup and keeps the report in memory. No database, real user data or external service is needed.

## Run it

Requires Node.js 22 or later. Install the two CLI formatting packages once:

```sh
npm install
```

Start the server in one terminal:

```sh
node server.mjs
```

In a second terminal, run:

```sh
node probe.mjs
node probe.mjs 10
```

The default is three concurrent report requests. Passing 10 starts ten.

## What the server does

- `GET /health` returns a small JSON response. It represents a normal, lightweight request.
- `GET /reports/export` compresses the same report using gzip and returns it. It compresses the report again on every request.
- `makeReport()` generates synthetic transaction data before the server starts listening. The fixed seed means the report is reproducible across restarts.
- The SHA-256 checksum is computed once from the original report. It is sent as a response header so the client can verify what it received.

## What the probe does

1. Warms up the connection, then sends ten health requests one at a time to measure normal response times.
2. Starts the requested number of report downloads concurrently. At the same time, it schedules 20 health checks, one every 30 ms, during roughly the first 600 ms of the run. Those checks may finish much later.
3. Compares health response times with and without the report workload.
4. Shows each report download time and checks that each decompressed report matches its checksum.

Chalk adds readable headings and status colors. cli-table3 formats the results into tables. Neither changes the server workload.

## Understanding the measurements

**p95 (95th percentile)** is the value at the 95% position after sorting the response times from fastest to slowest. With 20 samples, that is the 19th value. It helps show how long slower requests wait. **Slowest** is the largest measured value.

**Report download time** measures the time from starting the request until the response body has been received and decompressed by the client. The checksum calculation is excluded from this measurement. It is not a measurement of CPU time alone.

**Data check** verifies that the downloaded, decompressed contents match the server's checksum. It does not guarantee the business correctness of the report or independently establish trust in the server.

This is a small local experiment rather than a production benchmark. The client and server share one machine. The fixed health-check window also does not cover every moment of a long export run.

## The problem to investigate

The report is compressed synchronously inside an async request handler. Observe how the health endpoint behaves as the number of report requests increases. The baseline implementation has not been fixed.

Use the same number of transactions and report requests when comparing different implementations. Restart the server after changing code and repeat each measurement.

To change the dataset size:

```sh
REPORT_ROWS=180000 node server.mjs
```

The default is 180,000 rows. Keep this value unchanged between comparable runs.
