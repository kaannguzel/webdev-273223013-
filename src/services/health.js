import { pingDatabase } from '../data/health.js';

let inFlightProbe = null;

export async function checkDatabaseHealth({ timeoutMs = Number(process.env.HEALTH_TIMEOUT_MS) || 3000, ping } = {}) {
  const effectivePing = ping || global.mockPing || pingDatabase;

  if (inFlightProbe) {
    return inFlightProbe;
  }

  inFlightProbe = (async () => {
    let timeoutId;
    const timeoutPromise = new Promise(resolve => {
      timeoutId = setTimeout(() => resolve(false), timeoutMs);
    });
    const pingResult = Promise.resolve().then(effectivePing).then(() => true, () => false);
    const ok = await Promise.race([pingResult, timeoutPromise]);
    clearTimeout(timeoutId);
    inFlightProbe = null;
    return { ok, database: ok ? 'connected' : 'unavailable' };
  })();

  return inFlightProbe;
}
