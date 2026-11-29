const request = require('supertest');

jest.mock('../src/config/db', () => ({ query: jest.fn(), execute: jest.fn() }));

let app;
let traffic;

beforeEach(() => {
  jest.resetModules();
  app     = require('../src/app');
  traffic = require('../src/services/traffic.service');
});

function seed(overrides = {}) {
  traffic.record({
    requestId: 'r', timestamp: '2026-11-29T10:00:00.000Z', method: 'GET', path: '/a',
    status: 200, durationMs: 10, sourceIp: '192.168.56.20', requestSizeBytes: 0,
    responseSizeBytes: 5, experimentId: null, source: 'backend', proxyMode: 'direct',
    aborted: false, ...overrides,
  });
}

function seedMix() {
  seed({ requestId: '1', timestamp: '2026-11-29T10:00:00.000Z' });
  seed({ requestId: '2', timestamp: '2026-11-29T10:00:30.000Z', method: 'POST', status: 400, durationMs: 20 });
  seed({ requestId: '3', timestamp: '2026-11-29T10:01:00.000Z', status: 500, durationMs: 30, experimentId: 'exp-1' });
}

const ids = (res) => res.body.data.map((r) => r.requestId);

describe('GET /api/traffic', () => {
  it('returns an empty list when nothing has been collected', async () => {
    const res = await request(app).get('/api/traffic');

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ success: true, data: [], pagination: { limit: 50, offset: 0, total: 0 } });
    expect(res.headers['cache-control']).toBe('no-store');
  });

  it('paginates newest first', async () => {
    seedMix();

    const res = await request(app).get('/api/traffic?limit=1&offset=1');

    expect(ids(res)).toEqual(['2']);
    expect(res.body.pagination).toEqual({ limit: 1, offset: 1, total: 3 });
  });

  it.each([
    ['method=post', ['2']],
    ['status=500', ['3']],
    ['experimentId=exp-1', ['3']],
    ['source=reverse_proxy', []],
    ['from=2026-11-29T10:00:30Z&to=2026-11-29T10:00:30Z', ['2']],
    ['from=2026-11-29&to=2026-11-29', ['3', '2', '1']],
  ])('filters by %s', async (qs, expected) => {
    seedMix();

    const res = await request(app).get(`/api/traffic?${qs}`);

    expect(ids(res)).toEqual(expected);
  });

  it.each([
    'limit=0', 'limit=501', 'offset=-1', 'limit=abc', 'method=TRACE', 'status=99',
    'status=200&status=500', 'from=yesterday', 'from=2026-11-29T10:00:00', 'to=2026-13-45',
    'from=2026-11-30&to=2026-11-29', `experimentId=${'e'.repeat(65)}`, 'source=kali',
  ])('rejects %s', async (qs) => {
    const res = await request(app).get(`/api/traffic?${qs}`);

    expect(res.status).toBe(422);
    expect(res.body.success).toBe(false);
  });
});

describe('GET /api/traffic/stats', () => {
  it('calculates statistics from collected records only', async () => {
    seedMix();
    seed({ requestId: '4', timestamp: '2026-11-29T10:01:10.000Z', status: null, aborted: true, durationMs: 40 });

    const res = await request(app).get('/api/traffic/stats');

    expect(res.body.data).toMatchObject({
      source: 'backend',
      interval: 'minute',
      totalRequests: 4,
      byMethod: { GET: 3, POST: 1 },
      byStatusCategory: { '1xx': 0, '2xx': 1, '3xx': 0, '4xx': 1, '5xx': 1, aborted: 1 },
      averageDurationMs: 25,
      requestsPerInterval: [
        { start: '2026-11-29T10:00:00.000Z', count: 2 },
        { start: '2026-11-29T10:01:00.000Z', count: 2 },
      ],
    });
  });

  it('does not count proxy observations as backend requests', async () => {
    seed();
    seed({ source: 'reverse_proxy', proxyMode: 'reverse' });

    const res = await request(app).get('/api/traffic/stats');

    expect(res.body.data.totalRequests).toBe(1);
  });

  it('reports a null average when there is no data', async () => {
    const res = await request(app).get('/api/traffic/stats');

    expect(res.body.data).toMatchObject({ totalRequests: 0, averageDurationMs: null, requestsPerInterval: [] });
  });

  it('rejects an unknown interval', async () => {
    const res = await request(app).get('/api/traffic/stats?interval=week');

    expect(res.status).toBe(422);
  });
});

describe('traffic rate limit', () => {
  afterEach(() => {
    process.env.RATE_LIMIT_MAX_REQUESTS = '10000';
    delete process.env.TRAFFIC_RATE_LIMIT_MAX_REQUESTS;
  });

  it('has its own budget, separate from the demo endpoints', async () => {
    process.env.RATE_LIMIT_MAX_REQUESTS = '1';
    process.env.TRAFFIC_RATE_LIMIT_MAX_REQUESTS = '2';
    jest.resetModules();
    const limited = require('../src/app');

    expect((await request(limited).get('/api/traffic')).status).toBe(200);
    expect((await request(limited).get('/api/traffic')).status).toBe(200);
    expect((await request(limited).get('/api/traffic')).status).toBe(429);
    expect((await request(limited).get('/api/health')).status).not.toBe(429);
  });
});

describe('proxy event ingestion interface', () => {
  const event = {
    source: 'reverse_proxy', requestId: 'p-1', timestamp: '2026-11-29T10:00:00Z', method: 'get',
    path: '/api/demo/employee?password=x', status: 200, durationMs: 4, sourceIp: '192.168.56.20',
    requestSizeBytes: 0, responseSizeBytes: 9, experimentId: 'exp-1',
    headers: { authorization: 'Bearer abc' }, body: 'secret',
  };

  it('normalizes a proxy event and keeps only allowed fields', () => {
    const record = traffic.ingestProxyEvent(event);

    expect(record).toEqual({
      requestId: 'p-1', timestamp: '2026-11-29T10:00:00.000Z', method: 'GET',
      path: '/api/demo/employee', status: 200, durationMs: 4, sourceIp: '192.168.56.20',
      requestSizeBytes: 0, responseSizeBytes: 9, experimentId: 'exp-1',
      source: 'reverse_proxy', proxyMode: 'reverse', aborted: false,
    });
  });

  it.each([
    [{ source: 'backend' }], [{ requestId: '' }], [{ timestamp: 'nope' }],
    [{ method: 'NOPE' }], [{ path: 'http://x' }],
  ])('rejects %o', (bad) => {
    expect(() => traffic.ingestProxyEvent({ ...event, ...bad })).toThrow(TypeError);
  });

  it('is not exposed over HTTP', async () => {
    const res = await request(app).post('/api/traffic').send(event);

    expect(res.status).toBe(404);
    expect(traffic.query({ limit: 50, offset: 0 }).data).toEqual([]);
  });
});
