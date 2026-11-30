# Traffic Monitor API

Metadata about requests the backend actually received. Request and response bodies, headers and query strings are never stored.

## Record

```ts
interface TrafficRecord {
  requestId: string;                 // same value as the X-Request-ID response header
  timestamp: string;                 // ISO-8601 UTC, when the request arrived
  method: string;
  path: string;                      // no query string, max 512 characters
  status: number | null;             // null: client left before a response, or unknown
  durationMs: number | null;         // never null for backend records
  sourceIp: string | null;
  requestSizeBytes: number | null;   // body only; null for chunked uploads
  responseSizeBytes: number | null;  // body bytes written; 0 for HEAD, 204, 304
  experimentId: string | null;       // from X-Experiment-ID
  source: 'backend' | 'reverse_proxy' | 'transparent_proxy';
  proxyMode: 'direct' | 'reverse' | 'transparent';
  aborted: boolean;                  // connection closed before the response completed
}
```

`source` says who observed the request. On backend records, `proxyMode` depends only on the TCP peer:

- `reverse`: the connection came from an address in `TRUST_PROXY`. `sourceIp` is then the client address that proxy reported in `X-Forwarded-For` (`null` if that value is not an IP address). Software on the proxy host itself can make this any address, so it is only as trustworthy as that host. **Every** connection from that host counts, including a `curl` run on it directly or a different tool on it that opens its own connection to the backend.
- `direct`: any other peer. This does **not** prove that nothing intercepted the request; the backend cannot detect a transparent proxy.

The TCP peer is written to the server log (`peerIp`), not to the traffic record.

`requestId` comes from the client when it sends a valid one, so it is not guaranteed unique. Do not rely on it alone as a React list key.

## GET /api/traffic

Newest first.

| Parameter | Rule | Default |
|---|---|---|
| `limit` | 1-500 | 50 |
| `offset` | 0-100000 | 0 |
| `method` | GET, POST, PUT, PATCH, DELETE, OPTIONS, HEAD | |
| `status` | 100-599 | |
| `from`, `to` | `YYYY-MM-DD` (UTC; `to` includes the whole day) or ISO-8601 with `Z` or an offset. Inclusive. Encode `+` as `%2B` | |
| `experimentId` | 1-64 of `A-Z a-z 0-9 . _ : -` | |
| `source` | `backend`, `reverse_proxy`, `transparent_proxy` | all |

```json
{
  "success": true,
  "data": [
    {
      "requestId": "35434a36-f9f8-4fce-95b5-ebc216d86602",
      "timestamp": "2026-11-29T09:21:14.398Z",
      "method": "GET",
      "path": "/api/demo/invoices",
      "status": 500,
      "durationMs": 7.99,
      "sourceIp": "127.0.0.1",
      "requestSizeBytes": 0,
      "responseSizeBytes": 113,
      "experimentId": "live-1",
      "source": "backend",
      "proxyMode": "direct",
      "aborted": false
    }
  ],
  "pagination": { "limit": 50, "offset": 0, "total": 1 }
}
```

`total` is the number of retained records matching the filters. New traffic shifts offsets between pages.

## GET /api/traffic/stats

Takes the same filters, plus `interval` = `minute` (default), `hour` or `day`.
`source` defaults to `backend`, so a request seen by both a proxy and the backend is not counted twice.

```json
{
  "success": true,
  "data": {
    "source": "backend",
    "interval": "minute",
    "totalRequests": 6,
    "byMethod": { "GET": 4, "POST": 1, "HEAD": 1 },
    "byStatusCategory": { "1xx": 0, "2xx": 0, "3xx": 0, "4xx": 2, "5xx": 4, "aborted": 0 },
    "averageDurationMs": 14.42,
    "requestsPerInterval": [{ "start": "2026-11-29T09:21:00.000Z", "count": 6 }],
    "window": {
      "retainedRecords": 6,
      "maxRecords": 1000,
      "oldest": "2026-11-29T09:21:13.919Z",
      "newest": "2026-11-29T09:21:14.707Z"
    },
    "persistence": { "enabled": true, "failedWrites": 0 }
  }
}
```

- Statistics cover only the records still in memory, not all-time traffic.
- `averageDurationMs` is `null` when there is no data. Aborted requests are included.
- `requestsPerInterval` omits empty intervals; fill gaps with zero when charting.
- `window` ignores the filters.

## Errors

| Status | Meaning |
|---|---|
| 422 | Invalid parameter: `{ "success": false, "message": "Validation failed", "errors": [...] }` |
| 429 | Over the traffic rate limit (default 120 per minute per IP) |

## Frontend notes

- Poll no faster than every 2 seconds if you call both endpoints (that is 60 calls a minute).
- Show an empty state when `data` is `[]`, and an error state when the call fails. Never fall back to demo data.
- `/api/traffic*` calls are not recorded. Health checks and CORS preflights (`OPTIONS`) are recorded because they are real traffic.

## Storage and retention

- **Memory:** the latest `TRAFFIC_MAX_RECORDS` (default 1000). Lost on restart.
- **JSONL** (when `TRAFFIC_PERSISTENCE_ENABLED=true`): appended to `TRAFFIC_LOG_FILE`. At `TRAFFIC_LOG_MAX_BYTES` (10 MB) it rotates to `.1`, `.2` and so on; only `TRAFFIC_LOG_MAX_FILES` (5) old files are kept.
- The server does not reload JSONL into memory. After a restart, read the files directly for past experiments.
- Write failures are logged and counted in `persistence.failedWrites`; the API keeps running. A forced kill can lose writes still queued.
- Run one server process per log file.
- The files contain lab IP addresses and request paths. Protect them accordingly.

## Not covered

- `/api/traffic` has **no authentication**. CORS does not stop `curl`, so anyone who can reach the port can read the records. Restrict the port to the lab network.
- Requests rejected by Node before reaching Express (malformed HTTP, oversized headers) are not recorded.
- Proxy integration is **not active**.

## Remaining Kali / mitmproxy work

`trafficService.ingestProxyEvent(event)` validates and normalizes a proxy observation, but nothing calls it over the network. Still needed:

1. An ingestion route with authentication (for example a long random token from `.env`, compared in constant time), restricted to the Kali IP by application check and firewall, with its own body-size and rate limits.
2. A mitmproxy addon that sends only the record fields above, with `source` set to `reverse_proxy` or `transparent_proxy`, and sets `X-Request-ID` and `X-Experiment-ID` on forwarded requests.
3. Nginx reverse mode is already detected through `TRUST_PROXY` (see above). If mitmproxy also runs on the Kali host, those two cannot be told apart by address alone.
4. End-to-end testing. A proxy record with no backend record of the same `requestId` means the request may never have reached the backend.
5. Decide whether proxy records need a separate store, since they share the `TRAFFIC_MAX_RECORDS` limit with backend records.
