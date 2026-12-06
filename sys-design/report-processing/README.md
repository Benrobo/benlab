# Report processing

A local Node.js experiment using 180,000 synthetic transactions. The starting server builds a report once and compresses it synchronously on every download. There are no external services or real user records.

## Run

Requires Node.js 22 or later. In this folder:

```sh
npm install
node server.mjs
```

In a second terminal:

```sh
node probe.mjs 3
node probe.mjs 50
```

The argument is the number of concurrent report downloads. The probe measures ten idle health requests, then starts the report downloads and schedules 100 health requests, roughly 10 ms apart.

- **p95:** the 95th value out of 100 sorted busy response times.
- **Under 5 ms:** the exact count of busy checks strictly below 5 milliseconds.
- **Overlap:** the number of health checks started before the last report request finished. Outstanding requests include client polling, download and verification, not necessarily active compression.
- **Target:** at least 95 checks under 5 ms and all 100 started while a report request was outstanding.
- **Checksums:** each decompressed report must match the server's SHA-256 header; all reports in one run must have the same hash. Compare that hash across runs.

The probe also supports `node probe.mjs 50 jobs` as a client for a job-based API contract (PUT /jobs/:id, GET /jobs/:id, GET /jobs/:id/download). The original server does not yet implement these endpoints. Each job-mode request uses its own generated ID.

This is a local comparison, not a production load test. Keep the report size, request count and probe version fixed across candidates. Results vary with machine load.
