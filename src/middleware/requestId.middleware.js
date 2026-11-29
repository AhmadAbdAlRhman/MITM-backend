const { randomUUID } = require('crypto');
const { safeRequestId } = require('../utils/trafficFields');

// A client-supplied ID is kept for correlation only if it is short and plain,
// because it is written to logs and traffic records.
function requestId(req, res, next) {
  const id = safeRequestId(req.headers['x-request-id']) || randomUUID();
  req.id = id;
  res.setHeader('X-Request-ID', id);
  next();
}

module.exports = requestId;
