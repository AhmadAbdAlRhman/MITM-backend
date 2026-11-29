const trafficService = require('../services/traffic.service');
const { parseTime } = require('../utils/parseTime');

// Query values have already been validated by the route.
function filtersFrom({ method, status, from, to, experimentId, source }) {
  return {
    method: method?.toUpperCase(),
    status: status === undefined ? undefined : Number(status),
    from: from === undefined ? undefined : parseTime(from),
    to: to === undefined ? undefined : parseTime(to, { endOfDay: true }),
    experimentId,
    source,
  };
}

function getTraffic(req, res) {
  const { limit = '50', offset = '0' } = req.query;
  const result = trafficService.query({
    ...filtersFrom(req.query),
    limit: Number(limit),
    offset: Number(offset),
  });
  res.json({ success: true, ...result });
}

function getTrafficStats(req, res) {
  const data = trafficService.stats({ ...filtersFrom(req.query), interval: req.query.interval });
  res.json({ success: true, data });
}

module.exports = { getTraffic, getTrafficStats };
