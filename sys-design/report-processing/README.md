# Report processing

A local Node.js learning experiment. The service builds a deterministic report from 180,000 synthetic transactions. The original server compresses the report synchronously on each download.

## Start

Requires Node.js 22 or later.

```sh
npm install
node server.mjs
```

In another terminal, run:

```sh
node probe.mjs 3
node probe.mjs 50
```

The first argument is the number of concurrent report downloads. The probe measures ten idle health checks, then schedules 100 health checks about 10 ms apart during the report workload. It prints the 95th percentile, the slowest request, the exact number under 5 ms, and how many checks began before all report requests finished. The target is demonstrated only if at least 95 checks finish in under 5 ms and all 100 checks overlap with outstanding report requests. This does not establish that compression was active for every check; download, polling, and client-side verification are included in the outstanding workload. It is a small local experiment, not a production load test.

Each report is checked against the SHA-256 header of the original data. Compare the printed hash across runs with the same dataset.

A second probe mode, `node probe.mjs 10 jobs`, is a prepared client for a future job-based endpoint contract. It is not supported by the original server. It uses independent client-generated references, polls status, downloads completed results, and verifies checksums.

Keep the report size, request count, and probe version unchanged when comparing candidates. The baseline server is intentionally unchanged. No external services or real data are used.
