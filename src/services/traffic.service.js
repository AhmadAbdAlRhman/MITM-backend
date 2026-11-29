const net = require('net');
const env = require('../config/env');
const { createTrafficRepository } = require('../repositories/traffic.repository');
const fields = require('../utils/trafficFields');

const repository = createTrafficRepository({
  maxRecords: env.TRAFFIC_MAX_RECORDS,
  persist:    env.TRAFFIC_PERSISTENCE_ENABLED,
  file:       env.TRAFFIC_LOG_FILE,
  maxBytes:   env.TRAFFIC_LOG_MAX_BYTES,
  maxFiles:   env.TRAFFIC_LOG_MAX_FILES,
});

const INTERVALS = { minute: 60_000, hour: 3_600_000, day: 86_400_000 };

// Trusted, in-process entry point used by the request logger.
function record(event) {
  repository.add(event);
}

const count = (v) => (Number.isInteger(v) && v >= 0 ? v : null);

// Normalized entry point for a future, authenticated proxy collector.
// No HTTP route calls this: do not expose it without authentication.
function ingestProxyEvent(input = {}) {
  const source = ['reverse_proxy', 'transparent_proxy'].includes(input.source) ? input.source : null;
  const requestId = fields.safeRequestId(input.requestId);
  const time = Date.parse(input.timestamp);
  const method = String(input.method).toUpperCase();
  const validPath = typeof input.path === 'string' && input.path.startsWith('/');

  if (!source || !requestId || Number.isNaN(time) || !fields.METHODS.includes(method) || !validPath) {
    throw new TypeError('Invalid proxy traffic event');
  }

  const event = {
    requestId,
    timestamp: new Date(time).toISOString(),
    method,
    path: fields.safePath(input.path),
    status: Number.isInteger(input.status) && input.status >= 100 && input.status <= 599
      ? input.status
      : null,
    durationMs: Number.isFinite(input.durationMs) && input.durationMs >= 0 ? input.durationMs : null,
    sourceIp: net.isIP(input.sourceIp) ? input.sourceIp : null,
    requestSizeBytes: count(input.requestSizeBytes),
    responseSizeBytes: count(input.responseSizeBytes),
    experimentId: fields.safeExperimentId(input.experimentId),
    source,
    proxyMode: fields.PROXY_MODES[source],
    aborted: input.aborted === true,
  };
  repository.add(event);
  return event;
}

function matches(r, { method, status, from, to, experimentId, source }) {
  const time = Date.parse(r.timestamp);
  return (method === undefined || r.method === method)
    && (status === undefined || r.status === status)
    && (from === undefined || time >= from)
    && (to === undefined || time <= to)
    && (experimentId === undefined || r.experimentId === experimentId)
    && (source === undefined || r.source === source);
}

function query({ limit, offset, ...filters }) {
  const found = repository.all()
    .filter((r) => matches(r, filters))
    .reverse()
    // ISO-8601 UTC strings sort chronologically.
    .sort((a, b) => (b.timestamp || '').localeCompare(a.timestamp || ''));

  return {
    data: found.slice(offset, offset + limit),
    pagination: { limit, offset, total: found.length },
  };
}

// Defaults to backend records: a request seen by both a proxy and the backend
// must not be counted twice.
function stats({ source = 'backend', interval = 'minute', ...filters } = {}) {
  const all = repository.all();
  const found = all.filter((r) => matches(r, { ...filters, source }));
  const byMethod = {};
  const byStatusCategory = { '1xx': 0, '2xx': 0, '3xx': 0, '4xx': 0, '5xx': 0, aborted: 0 };
  const buckets = new Map();
  let durationSum = 0;
  let durationCount = 0;

  for (const r of found) {
    byMethod[r.method] = (byMethod[r.method] || 0) + 1;

    if (r.aborted) byStatusCategory.aborted += 1;
    else if (r.status !== null) byStatusCategory[`${Math.floor(r.status / 100)}xx`] += 1;

    if (r.durationMs !== null) {
      durationSum += r.durationMs;
      durationCount += 1;
    }

    const size = INTERVALS[interval];
    const start = Math.floor(Date.parse(r.timestamp) / size) * size;
    buckets.set(start, (buckets.get(start) || 0) + 1);
  }

  const times = all.map((r) => r.timestamp).sort();

  return {
    source,
    interval,
    totalRequests: found.length,
    byMethod,
    byStatusCategory,
    averageDurationMs: durationCount ? Math.round((durationSum / durationCount) * 100) / 100 : null,
    requestsPerInterval: [...buckets]
      .sort(([a], [b]) => a - b)
      .map(([start, n]) => ({ start: new Date(start).toISOString(), count: n })),
    window: {
      retainedRecords: all.length,
      maxRecords: repository.maxRecords,
      oldest: times[0] ?? null,
      newest: times[times.length - 1] ?? null,
    },
    persistence: repository.persistenceStatus(),
  };
}

module.exports = {
  INTERVALS: Object.keys(INTERVALS),
  record,
  ingestProxyEvent,
  query,
  stats,
  flush: () => repository.flush(),
};
