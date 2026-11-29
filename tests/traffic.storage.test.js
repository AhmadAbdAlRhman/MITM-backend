const fs   = require('fs');
const os   = require('os');
const path = require('path');

const { createTrafficRepository } = require('../src/repositories/traffic.repository');
const logger = require('../src/utils/logger');

let dir;
beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'traffic-')); });
afterEach(() => {
  jest.restoreAllMocks();
  fs.rmSync(dir, { recursive: true, force: true });
});

const rec = (n) => ({ requestId: String(n) });
const lines = (file) => fs.readFileSync(file, 'utf8').trim().split('\n').map((l) => JSON.parse(l));

describe('traffic repository', () => {
  it('keeps at most maxRecords, dropping the oldest', () => {
    const repo = createTrafficRepository({ maxRecords: 2 });

    [1, 2, 3].forEach((n) => repo.add(rec(n)));

    expect(repo.all()).toEqual([rec(2), rec(3)]);
  });

  it('writes no file when persistence is disabled', async () => {
    const file = path.join(dir, 't.jsonl');
    const repo = createTrafficRepository({ file, persist: false });

    repo.add(rec(1));
    await repo.flush();

    expect(fs.existsSync(file)).toBe(false);
  });

  it('appends JSON lines, creating the directory', async () => {
    const file = path.join(dir, 'nested', 't.jsonl');
    const repo = createTrafficRepository({ file, persist: true });

    repo.add(rec(1));
    repo.add(rec(2));
    await repo.flush();

    expect(lines(file)).toEqual([rec(1), rec(2)]);
    expect(repo.persistenceStatus()).toEqual({ enabled: true, failedWrites: 0 });
  });

  it('rotates by size and keeps only maxFiles old files', async () => {
    const file = path.join(dir, 't.jsonl');
    const repo = createTrafficRepository({ file, persist: true, maxBytes: 20, maxFiles: 2 });

    [1, 2, 3, 4].forEach((n) => repo.add(rec(n)));
    await repo.flush();

    expect(fs.readdirSync(dir).sort()).toEqual(['t.jsonl', 't.jsonl.1', 't.jsonl.2']);
    expect(lines(file)).toEqual([rec(4)]);
    expect(lines(`${file}.2`)).toEqual([rec(2)]);
  });

  it('logs and counts write failures without throwing', async () => {
    const blocker = path.join(dir, 'not-a-dir');
    fs.writeFileSync(blocker, '');
    const error = jest.spyOn(logger, 'error').mockImplementation(() => {});
    const repo = createTrafficRepository({ file: path.join(blocker, 't.jsonl'), persist: true });

    expect(() => repo.add(rec(1))).not.toThrow();
    await repo.flush();

    expect(error).toHaveBeenCalled();
    expect(repo.persistenceStatus().failedWrites).toBe(1);
    expect(repo.all()).toEqual([rec(1)]);
  });
});

describe('logger redaction', () => {
  it('redacts credential-like keys at any depth and keeps arrays as arrays', () => {
    process.env.LOG_LEVEL = 'info';
    let out = '';
    jest.spyOn(process.stdout, 'write').mockImplementation((s) => { out += s; return true; });

    logger.info('x', {
      accessToken: 'a1', 'set-cookie': 'a2', 'x-api-key': 'a3',
      list: [{ db_password: 'a4' }], deep: { a: { b: { c: { password: 'a5' } } } },
    });
    process.env.LOG_LEVEL = 'error';

    expect(out).not.toMatch(/a[1-5]"/);
    expect(Array.isArray(JSON.parse(out).list)).toBe(true);
  });
});
