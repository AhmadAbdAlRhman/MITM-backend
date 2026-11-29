const http    = require('http');
const express = require('express');
const request = require('supertest');

jest.mock('../src/config/db', () => ({ query: jest.fn(), execute: jest.fn() }));

let app;
let db;
let traffic;

beforeEach(() => {
  jest.resetModules();
  db      = require('../src/config/db');
  app     = require('../src/app');
  traffic = require('../src/services/traffic.service');
});

const records = () => traffic.query({ limit: 500, offset: 0 }).data;

async function waitFor(count) {
  for (let i = 0; i < 100 && records().length < count; i += 1) {
    await new Promise((r) => setTimeout(r, 10));
  }
  return records();
}

describe('traffic collection', () => {
  it('records a successful request with normalized metadata', async () => {
    db.execute.mockResolvedValueOnce([[{ id: 1 }]]);

    const res = await request(app)
      .get('/api/demo/employee?token=supersecret')
      .set('X-Request-ID', 'req-1')
      .set('X-Experiment-ID', 'experiment-001');
    const [record] = await waitFor(1);

    expect(record).toEqual({
      requestId: 'req-1',
      timestamp: expect.stringMatching(/^\d{4}-\d{2}-\d{2}T.*Z$/),
      method: 'GET',
      path: '/api/demo/employee',
      status: 200,
      durationMs: expect.any(Number),
      sourceIp: expect.stringContaining('127.0.0.1'),
      requestSizeBytes: 0,
      responseSizeBytes: Buffer.byteLength(res.text),
      experimentId: 'experiment-001',
      source: 'backend',
      proxyMode: 'direct',
      aborted: false,
    });
    expect(record.durationMs).toBeGreaterThan(0);
  });

  it('measures the time the handler actually took', async () => {
    db.execute.mockImplementationOnce(
      () => new Promise((r) => setTimeout(() => r([[{ id: 1 }]]), 60)),
    );

    await request(app).get('/api/demo/employee');
    const [record] = await waitFor(1);

    expect(record.durationMs).toBeGreaterThanOrEqual(45);
  });

  it('records 500 responses', async () => {
    db.execute.mockRejectedValueOnce(new Error('DB failure'));

    await request(app).get('/api/demo/employee');
    const [record] = await waitFor(1);

    expect(record.status).toBe(500);
  });

  it('records body-parser 400s with request size and without sensitive data', async () => {
    const body = '{"password": hunter2';

    const res = await request(app)
      .post('/api/demo/employee')
      .set('Content-Type', 'application/json')
      .set('Authorization', 'Bearer abc123')
      .set('Cookie', 'session=zzz')
      .send(body);
    const [record] = await waitFor(1);

    expect(res.status).toBe(400);
    expect(record.status).toBe(400);
    expect(record.requestSizeBytes).toBe(Buffer.byteLength(body));
    expect(JSON.stringify(record)).not.toMatch(/hunter2|abc123|zzz/);
  });

  it('does not write malformed request bodies to the error log', async () => {
    let written = '';
    const spy = jest.spyOn(process.stderr, 'write').mockImplementation((s) => { written += s; return true; });

    await request(app)
      .post('/api/demo/employee')
      .set('Content-Type', 'application/json')
      .send('hunter2');
    spy.mockRestore();

    expect(written).not.toContain('hunter2');
  });

  it('replaces unsafe request IDs and drops unsafe experiment IDs', async () => {
    db.query.mockResolvedValueOnce([[]]);

    const res = await request(app)
      .get('/api/health')
      .set('X-Request-ID', 'x'.repeat(500))
      .set('X-Experiment-ID', 'e'.repeat(65));
    const [record] = await waitFor(1);

    expect(res.headers['x-request-id']).toHaveLength(36);
    expect(record.requestId).toBe(res.headers['x-request-id']);
    expect(record.experimentId).toBeNull();
  });

  it('ignores X-Forwarded-For when no proxy is trusted', async () => {
    db.query.mockResolvedValueOnce([[]]);

    await request(app).get('/api/health').set('X-Forwarded-For', '10.9.9.9');
    const [record] = await waitFor(1);

    expect(record.sourceIp).not.toBe('10.9.9.9');
  });

  it('does not record the monitor polling its own API', async () => {
    await request(app).get('/api/traffic');
    await request(app).get('/API/Traffic/stats');
    await new Promise((r) => setTimeout(r, 30));

    expect(records()).toEqual([]);
  });

  it('records a client disconnect exactly once, with no invented status', async () => {
    const requestLogger = require('../src/middleware/requestLogger.middleware');
    const slow = express();
    let arrived;
    const reached = new Promise((r) => { arrived = r; });
    slow.use(requestLogger);
    slow.get('/slow', () => arrived());
    const server = slow.listen(0);

    const client = http.get({ port: server.address().port, path: '/slow' });
    client.on('error', () => {});
    await reached;
    client.destroy();
    await waitFor(1);
    await new Promise((r) => setTimeout(r, 30));
    server.close();

    expect(records()).toHaveLength(1);
    expect(records()[0]).toMatchObject({ path: '/slow', status: null, aborted: true });
  });
});
