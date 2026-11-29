// Accepts YYYY-MM-DD (UTC) or a datetime with an explicit zone. Returns epoch ms or NaN.
const ISO = /^(\d{4})-(\d{2})-(\d{2})(T\d{2}:\d{2}(:\d{2}(\.\d{1,3})?)?(Z|[+-]\d{2}:\d{2}))?$/;

function parseTime(value, { endOfDay = false } = {}) {
  const match = typeof value === 'string' && ISO.exec(value);
  if (!match) return NaN;

  // Date.parse silently rolls 02-30 over to March, so check the calendar date.
  const [, year, month, day, time] = match;
  const date = new Date(Date.UTC(year, month - 1, day));
  if (date.getUTCMonth() !== month - 1 || date.getUTCDate() !== Number(day)) return NaN;

  const ms = Date.parse(value);
  return !time && endOfDay ? ms + 86_400_000 - 1 : ms;
}

module.exports = { parseTime };
