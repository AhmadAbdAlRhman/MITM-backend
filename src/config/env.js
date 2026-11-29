const path = require('path');

const positiveInt = (value, fallback, max = Number.MAX_SAFE_INTEGER) => {
  const n = parseInt(value, 10);
  return n > 0 ? Math.min(n, max) : fallback;
};

const env = {
  NODE_ENV: process.env.NODE_ENV || 'development',
  PORT: parseInt(process.env.PORT, 10) || 8080,

  DB_HOST: process.env.DB_HOST,
  DB_PORT: parseInt(process.env.DB_PORT, 10) || 3306,
  DB_NAME: process.env.DB_NAME,
  DB_USER: process.env.DB_USER,
  DB_PASSWORD: process.env.DB_PASSWORD,

  CORS_ORIGINS: (process.env.CORS_ORIGINS || 'http://192.168.56.30:5173,http://localhost:5173')
    .split(',')
    .map((o) => o.trim())
    .filter(Boolean),

  LOG_LEVEL: process.env.LOG_LEVEL || 'info',
  RATE_LIMIT_WINDOW_MS: parseInt(process.env.RATE_LIMIT_WINDOW_MS, 10) || 60_000,
  RATE_LIMIT_MAX_REQUESTS: parseInt(process.env.RATE_LIMIT_MAX_REQUESTS, 10) || 100,

  // IPs or CIDR ranges of proxies allowed to set X-Forwarded-For. Empty: none.
  TRUST_PROXY: (process.env.TRUST_PROXY || '')
    .split(',')
    .map((p) => p.trim())
    .filter(Boolean),

  TRAFFIC_MAX_RECORDS: positiveInt(process.env.TRAFFIC_MAX_RECORDS, 1000, 100_000),
  TRAFFIC_RATE_LIMIT_MAX_REQUESTS: positiveInt(process.env.TRAFFIC_RATE_LIMIT_MAX_REQUESTS, 120),
  TRAFFIC_PERSISTENCE_ENABLED: process.env.TRAFFIC_PERSISTENCE_ENABLED === 'true',
  // Relative paths are resolved from the backend directory, not the shell's cwd.
  TRAFFIC_LOG_FILE: path.resolve(
    __dirname, '../..', process.env.TRAFFIC_LOG_FILE || './storage/traffic.jsonl',
  ),
  TRAFFIC_LOG_MAX_BYTES: positiveInt(process.env.TRAFFIC_LOG_MAX_BYTES, 10 * 1024 * 1024),
  TRAFFIC_LOG_MAX_FILES: positiveInt(process.env.TRAFFIC_LOG_MAX_FILES, 5, 100),
};

if (process.env.NODE_ENV !== 'test') {
  const required = ['DB_HOST', 'DB_NAME', 'DB_USER', 'DB_PASSWORD'];
  const missing = required.filter((k) => !env[k]);
  if (missing.length > 0) {
    throw new Error(`Missing required environment variables: ${missing.join(', ')}`);
  }
}

module.exports = env;
