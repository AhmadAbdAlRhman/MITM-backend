const { Router } = require('express');
const { query } = require('express-validator');
const { getTraffic, getTrafficStats } = require('../controllers/traffic.controller');
const { INTERVALS } = require('../services/traffic.service');
const { trafficLimiter } = require('../middleware/rateLimit.middleware');
const validate = require('../middleware/validate.middleware');
const { METHODS, SOURCES, safeExperimentId } = require('../utils/trafficFields');
const { parseTime } = require('../utils/parseTime');

// A repeated parameter arrives as an array, so every check requires a string.
const rule = (name, message, check) =>
  query(name)
    .optional()
    .custom((value, meta) => typeof value === 'string' && check(value, meta))
    .withMessage(message);

const integer = (min, max) => (v) => /^\d{1,9}$/.test(v) && Number(v) >= min && Number(v) <= max;
const oneOf = (list) => (v) => list.includes(v);

const filterRules = [
  rule('method', `method must be one of ${METHODS.join(', ')}`, (v) => METHODS.includes(v.toUpperCase())),
  rule('status', 'status must be 100-599', integer(100, 599)),
  rule('from', 'from must be YYYY-MM-DD or ISO-8601 with a time zone', (v) => !Number.isNaN(parseTime(v))),
  rule('to', 'to must be a valid date not earlier than from', (v, { req }) => {
    const to = parseTime(v, { endOfDay: true });
    const from = parseTime(req.query.from);
    return !Number.isNaN(to) && !(from > to);
  }),
  rule('experimentId', 'experimentId is invalid', (v) => safeExperimentId(v) !== null),
  rule('source', `source must be one of ${SOURCES.join(', ')}`, oneOf(SOURCES)),
];

const router = Router();

router.use(trafficLimiter, (req, res, next) => {
  res.setHeader('Cache-Control', 'no-store');
  next();
});

router.get(
  '/',
  rule('limit', 'limit must be 1-500', integer(1, 500)),
  rule('offset', 'offset must be 0-100000', integer(0, 100_000)),
  filterRules,
  validate,
  getTraffic,
);

router.get(
  '/stats',
  rule('interval', `interval must be one of ${INTERVALS.join(', ')}`, oneOf(INTERVALS)),
  filterRules,
  validate,
  getTrafficStats,
);

module.exports = router;
