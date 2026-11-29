// Shared rules for client-controlled values that end up in logs and traffic records.

const REQUEST_ID    = /^[A-Za-z0-9._:-]{1,128}$/;
const EXPERIMENT_ID = /^[A-Za-z0-9._:-]{1,64}$/;
const METHODS       = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS', 'HEAD'];
const PROXY_MODES   = { backend: 'direct', reverse_proxy: 'reverse', transparent_proxy: 'transparent' };
const SOURCES       = Object.keys(PROXY_MODES);
const MAX_PATH      = 512;

const matching = (pattern, value) => (typeof value === 'string' && pattern.test(value) ? value : null);

// Drops the query string and fragment (they may carry secrets), and the
// scheme/authority of absolute-form URLs (which may carry user:password).
function safePath(url) {
  return url
    .split(/[?#]/)[0]
    .replace(/^[a-z][a-z0-9+.-]*:\/\/[^/]*/i, '')
    .slice(0, MAX_PATH) || '/';
}

module.exports = {
  METHODS,
  SOURCES,
  PROXY_MODES,
  safeRequestId:    (value) => matching(REQUEST_ID, value),
  safeExperimentId: (value) => matching(EXPERIMENT_ID, value),
  safePath,
};
