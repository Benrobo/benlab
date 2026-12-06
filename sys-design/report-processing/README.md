# Report processing experiment

A small local Node.js service for studying the impact of CPU-heavy report exports on unrelated API requests. It builds a deterministic synthetic transaction report at startup and returns the compressed report on demand. There is no database, real user data, external service or client application.

Requires Node.js 22 or later. No installation is necessary.

Run in the integrated terminal:

```sh
node server.mjs
```

In a second integrated terminal in the same editor:

```sh
node probe.mjs 3
```

The probe first measures idle health requests, then makes three concurrent report requests while measuring health requests again. It also checks each decompressed response against the server's report checksum. Repeat the probe under the same conditions to compare results. This is a small local experiment, not a production load test.

The current prototype compresses the report synchronously inside an async request handler. Investigate the effect of this choice. The implementation has not been changed to fix it. The same workload can be reused to compare other approaches.

Use `REPORT_ROWS=180000` (the default) or another fixed positive row count when starting the server. Keep the row count and probe concurrency identical when comparing approaches. The numbers depend on the machine. A single static report also makes caching a possible alternative, but cache freshness needs its own design when the source data changes.
