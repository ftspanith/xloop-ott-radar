import dns from 'node:dns';
import { timingSafeEqual } from 'node:crypto';

export function configureDnsOrder() {
  if (typeof dns.setDefaultResultOrder === 'function') {
    dns.setDefaultResultOrder('ipv4first');
  }
}

export function isTransientTelegramError(error) {
  const code = String(error?.code || error?.cause?.code || '').toUpperCase();
  const status = Number(error?.statusCode || error?.status || error?.error_code || error?.response?.error_code || 0);
  if ([400, 401, 403, 404].includes(status)) return false;
  if (status === 429 || (status >= 500 && status < 600)) return true;
  if (['ECONNRESET', 'ETIMEDOUT', 'ECONNREFUSED', 'EAI_AGAIN', 'ENOTFOUND', 'EPIPE', 'UND_ERR_CONNECT_TIMEOUT', 'ABORT_ERR'].includes(code)) {
    return true;
  }
  return /ECONNRESET|ETIMEDOUT|network error|socket hang up|fetch failed|aborted/i.test(String(error?.message || ''));
}

export async function retryAsync(fn, { attempts = 3, delayMs = 600 } = {}) {
  let lastError = null;
  const maxTries = Math.max(1, Number(attempts) || 1);
  for (let attempt = 1; attempt <= maxTries; attempt += 1) {
    try {
      return await fn();
    } catch (error) {
      lastError = error;
      if (attempt >= maxTries || !isTransientTelegramError(error)) throw error;
      const retryAfterSec = Number(error?.parameters?.retry_after || error?.response?.parameters?.retry_after || 0);
      const waitMs = retryAfterSec > 0 ? retryAfterSec * 1000 : delayMs * attempt;
      await new Promise((resolve) => setTimeout(resolve, waitMs));
    }
  }
  throw lastError;
}

export const retryTelegramCall = retryAsync;

export function safeSecretMatch(provided, expected) {
  const left = Buffer.from(String(provided || ''), 'utf8');
  const right = Buffer.from(String(expected || ''), 'utf8');
  if (!expected || left.length !== right.length) return false;
  return timingSafeEqual(left, right);
}

export async function readJsonBody(req, maxBytes = 512 * 1024) {
  if (req && req.body && typeof req.body === 'object') return req.body;
  if (typeof req?.body === 'string') return JSON.parse(req.body);

  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    req.on('data', (chunk) => {
      total += chunk.length;
      if (total > maxBytes) {
        const err = new Error('Payload too large');
        err.statusCode = 413;
        reject(err);
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      try {
        const raw = Buffer.concat(chunks).toString('utf8').trim();
        resolve(raw ? JSON.parse(raw) : {});
      } catch {
        const err = new Error('Invalid JSON body');
        err.statusCode = 400;
        reject(err);
      }
    });
    req.on('error', reject);
  });
}
