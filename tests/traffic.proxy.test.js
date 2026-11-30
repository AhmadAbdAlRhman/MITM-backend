const request = require('supertest');

jest.mock('../src/config/db', () => ({ query: jest.fn(), execute: jest.fn() }));

const KALI   = '192.168.56.10';
const CLIENT = '192.168.56.20';

let app;
let traffic;

beforeEach(() => {
  process.env.TRUST_PROXY = KALI;
  jest.resetModules();
  require('../src/config/db').query.mockResolvedValue([[]]);
  app     = require('../src/app');
  traffic = require('../src/services/traffic.service');
});

afterEach(() => {
  delete process.env.TRUST_PROXY;
  jest.restoreAllMocks();
});

// The real app, with only the TCP peer address of the connection replaced.
const from = (peer) => request((req, res) => {
  Object.defineProperty(req.socket, 'remoteAddress', { value: peer, configurable: true });
  app(req, res);
});

async function recorded() {
  const read = () => traffic.query({ limit: 2, offset: 0 });
  for (let i = 0; i < 100 && !read().data.length; i += 1) {
    await new Promise((r) => setTimeout(r, 10));
  }
  expect(read().pagination.total).toBe(1);
  return read().data[0];
}

// Nginx $proxy_add_x_forwarded_for: whatever the client sent, then the client's address.
const viaNginx = (clientSent) => [clientSent, CLIENT].filter(Boolean).join(', ');

describe('reverse proxy detection', () => {
  it('classifies a direct client as direct, with its own address', async () => {
    await from(CLIENT).get('/api/health');

    expect(await recorded()).toMatchObject({ sourceIp: CLIENT, proxyMode: 'direct', source: 'backend' });
  });

  it('classifies a request from Kali as reverse and records the original client', async () => {
    await from(KALI).get('/api/health').set('X-Forwarded-For', viaNginx());

    expect(await recorded()).toMatchObject({ sourceIp: CLIENT, proxyMode: 'reverse', source: 'backend' });
  });

  it.each(['10.9.9.9', KALI, `10.9.9.9, ${KALI}`])(
    'ignores "%s" forged by a client ahead of the address Nginx appended',
    async (forged) => {
      await from(KALI).get('/api/health').set('X-Forwarded-For', viaNginx(forged));

      expect(await recorded()).toMatchObject({ sourceIp: CLIENT, proxyMode: 'reverse' });
    },
  );

  it.each([
    [CLIENT, KALI],
    [CLIENT, `10.9.9.9, ${KALI}`],
    [`::ffff:${CLIENT}`, `::ffff:${KALI}`],
  ])('ignores forwarding headers from untrusted peer %s sending "%s"', async (peer, forged) => {
    await from(peer).get('/api/health').set('X-Forwarded-For', forged);

    expect(await recorded()).toMatchObject({ sourceIp: CLIENT, proxyMode: 'direct' });
  });

  it('records no source address when the forwarded value is not an IP', async () => {
    await from(KALI).get('/api/health').set('X-Forwarded-For', 'not-an-ip');

    expect(await recorded()).toMatchObject({ sourceIp: null, proxyMode: 'reverse' });
  });

  it('does not let an untrusted client spoof its address or the proxy mode', async () => {
    await from(CLIENT)
      .get('/api/health')
      .set('X-Forwarded-For', KALI)
      .set('X-Real-IP', '10.9.9.9');

    expect(await recorded()).toMatchObject({ sourceIp: CLIENT, proxyMode: 'direct' });
  });

  it('normalizes IPv4-mapped peer and client addresses', async () => {
    const logger = require('../src/utils/logger');
    const info = jest.spyOn(logger, 'info').mockImplementation(() => {});

    await from(`::ffff:${KALI}`).get('/api/health').set('X-Forwarded-For', `::ffff:${CLIENT}`);

    expect(await recorded()).toMatchObject({ sourceIp: CLIENT, proxyMode: 'reverse' });
    expect(info).toHaveBeenCalledWith('http', expect.objectContaining({ peerIp: KALI, ip: CLIENT }));
  });

  it('classifies everything as direct when no proxy is configured', async () => {
    delete process.env.TRUST_PROXY;
    jest.resetModules();
    app     = require('../src/app');
    traffic = require('../src/services/traffic.service');
    require('../src/config/db').query.mockResolvedValue([[]]);
    expect(app.get('trust proxy')).toBe(false);

    await from(KALI).get('/api/health').set('X-Forwarded-For', CLIENT);

    expect(await recorded()).toMatchObject({ sourceIp: KALI, proxyMode: 'direct' });
  });

  it('logs the TCP peer without adding it to the traffic record', async () => {
    const logger = require('../src/utils/logger');
    const info = jest.spyOn(logger, 'info').mockImplementation(() => {});

    await from(KALI).get('/api/health').set('X-Forwarded-For', CLIENT);
    const record = await recorded();

    expect(info).toHaveBeenCalledWith('http', expect.objectContaining({
      peerIp: KALI, ip: CLIENT, proxyMode: 'reverse',
    }));
    expect(record).not.toHaveProperty('peerIp');
  });
});
