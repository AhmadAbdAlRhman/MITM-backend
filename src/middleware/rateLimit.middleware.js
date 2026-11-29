const rateLimit = require('express-rate-limit');
const env = require('../config/env');

const limiter = (options) =>
  rateLimit({
    windowMs: env.RATE_LIMIT_WINDOW_MS,
    standardHeaders: true,
    legacyHeaders: false,
    message: {
      success: false,
      message: 'Too many requests. Please try again later.',
    },
    ...options,
  });

// /api/traffic has its own budget so dashboard polling cannot starve the demo
// endpoints. req.path is relative to the /api mount point.
const apiLimiter = limiter({
  max: env.RATE_LIMIT_MAX_REQUESTS,
  skip: (req) => /^\/traffic(\/|$)/i.test(req.path),
});

const trafficLimiter = limiter({ max: env.TRAFFIC_RATE_LIMIT_MAX_REQUESTS });

module.exports = { apiLimiter, trafficLimiter };
