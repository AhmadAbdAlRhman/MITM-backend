const { isIP } = require('net');
const logger = require('../utils/logger');
const trafficService = require('../services/traffic.service');
const { PROXY_MODES, safeExperimentId, safePath } = require('../utils/trafficFields');

// The monitor's own polling must not push research traffic out of the store.
const MONITOR_PATH = /^\/api\/traffic(\/|$)/i;

// Body bytes only. null means unknown (chunked upload): never guessed.
function requestSize(headers) {
  if (headers['content-length'] !== undefined) return Number(headers['content-length']);
  return headers['transfer-encoding'] === undefined ? 0 : null;
}

// ::ffff:192.168.56.10 -> 192.168.56.10. Anything that is not an IP address
// (a trusted proxy can forward arbitrary text) becomes null.
const plainIp = (ip) => {
  const plain = ip?.replace(/^::ffff:(?=\d+\.\d+\.\d+\.\d+$)/i, '');
  return isIP(plain) ? plain : null;
};

// Decided by the TCP peer, never by forwarding headers, which clients can forge.
// Uses the same compiled TRUST_PROXY rule that Express applies to req.ip.
function proxyModeFor(req, peerIp) {
  const trusts = req.app.get('trust proxy fn');
  return peerIp && trusts(peerIp, 0) ? PROXY_MODES.reverse_proxy : PROXY_MODES.backend;
}

// Counts response body bytes as they are written, without keeping them.
function countResponseBytes(res) {
  let bytes = 0;
  for (const name of ['write', 'end']) {
    const original = res[name];
    res[name] = function counted(chunk, encoding, ...rest) {
      const open = !this.writableEnded;
      const result = original.call(this, chunk, encoding, ...rest);
      if (open && (typeof chunk === 'string' || chunk instanceof Uint8Array)) {
        bytes += Buffer.byteLength(chunk, typeof encoding === 'string' ? encoding : undefined);
      }
      return result;
    };
  }
  return () => bytes;
}

// Collects request/response metadata for structured logging and traffic monitoring.
// X-Experiment-ID header is the mitmproxy integration point: the proxy injects
// it on intercepted traffic so experiment sessions can be correlated by ID
// across both proxy logs and backend logs without exposing raw credentials.
function requestLogger(req, res, next) {
  const startAt = process.hrtime.bigint();
  const timestamp = new Date().toISOString();
  // Captured now: routers rewrite req.url while handling the request.
  const path = safePath(req.originalUrl);
  // Addresses are unavailable once the socket is destroyed, so read them now.
  // req.ip is the original client when the peer is trusted, otherwise the peer.
  const sourceIp = plainIp(req.ip);
  const peerIp = plainIp(req.socket.remoteAddress);
  const proxyMode = proxyModeFor(req, peerIp);
  const responseBytes = countResponseBytes(res);
  let done = false;

  function complete() {
    if (done) return;
    done = true;

    const durationMs = Math.round(Number(process.hrtime.bigint() - startAt) / 10_000) / 100;
    const aborted = !res.writableFinished;
    const status = aborted && !res.headersSent ? null : res.statusCode;
    const experimentId = safeExperimentId(req.headers['x-experiment-id']);
    const bodyless = req.method === 'HEAD' || status === 204 || status === 304;

    logger.info('http', {
      requestId:    req.id,
      method:       req.method,
      path,
      status,
      durationMs,
      ip:           sourceIp,
      peerIp,
      proxyMode,
      contentLength: res.getHeader('content-length') ?? null,
      experimentId,
      ...(aborted && { aborted }),
    });

    if (MONITOR_PATH.test(path)) return;

    trafficService.record({
      requestId: req.id ?? null,
      timestamp,
      method: req.method,
      path,
      status,
      durationMs,
      sourceIp,
      requestSizeBytes: requestSize(req.headers),
      responseSizeBytes: bodyless ? 0 : responseBytes(),
      experimentId,
      source: 'backend',
      proxyMode,
      aborted,
    });
  }

  // 'finish' fires for delivered responses; 'close' alone means the client left.
  res.once('finish', complete);
  res.once('close', complete);

  next();
}

module.exports = requestLogger;
