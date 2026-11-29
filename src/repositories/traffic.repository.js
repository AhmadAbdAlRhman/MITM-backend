const fs     = require('fs/promises');
const path   = require('path');
const logger = require('../utils/logger');

const MAX_PENDING_WRITES = 10_000;

const ignoreMissing = (err) => {
  if (err.code !== 'ENOENT') throw err;
};

// Bounded in-memory store with optional append-only JSONL persistence.
function createTrafficRepository({
  maxRecords = 1000,
  persist = false,
  file,
  maxBytes = 10 * 1024 * 1024,
  maxFiles = 5,
} = {}) {
  const records = [];
  let queue = Promise.resolve();
  let pending = 0;
  let failedWrites = 0;

  function reportFailure(reason) {
    failedWrites += 1;
    // First failure, then every 100th, so a full disk cannot flood the log.
    if (failedWrites === 1 || failedWrites % 100 === 0) {
      logger.error('traffic persistence failed', { reason, failedWrites });
    }
  }

  // file -> file.1 -> ... -> file.<maxFiles>; anything older is deleted.
  async function rotate() {
    await fs.rm(`${file}.${maxFiles}`, { force: true });
    for (let i = maxFiles - 1; i >= 1; i -= 1) {
      await fs.rename(`${file}.${i}`, `${file}.${i + 1}`).catch(ignoreMissing);
    }
    await fs.rename(file, `${file}.1`);
  }

  async function append(line) {
    await fs.mkdir(path.dirname(file), { recursive: true, mode: 0o700 });
    const size = await fs.stat(file).then((s) => s.size, (err) => {
      ignoreMissing(err);
      return 0;
    });
    if (size > 0 && size + Buffer.byteLength(line) > maxBytes) await rotate();
    await fs.appendFile(file, line, { mode: 0o600 });
  }

  function add(record) {
    records.push(record);
    if (records.length > maxRecords) records.shift();

    if (!persist) return;
    if (pending >= MAX_PENDING_WRITES) {
      reportFailure('write queue full; record not persisted');
      return;
    }
    pending += 1;
    const line = `${JSON.stringify(record)}\n`;
    // Writes are chained so lines never interleave and rotation never races.
    queue = queue
      .then(() => append(line))
      .catch((err) => reportFailure(err.message))
      .finally(() => { pending -= 1; });
  }

  return {
    add,
    all: () => records.slice(),
    flush: () => queue,
    maxRecords,
    persistenceStatus: () => ({ enabled: persist, failedWrites }),
  };
}

module.exports = { createTrafficRepository };
