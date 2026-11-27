import 'server-only';
import { createHash } from 'node:crypto';

// Use one shared Redis store: process-local counters do not protect Vercel instances.
const LUA = `
local minute = tonumber(redis.call('GET', KEYS[1]) or '0')
local hour = tonumber(redis.call('GET', KEYS[2]) or '0')
if minute >= tonumber(ARGV[1]) or hour >= tonumber(ARGV[2]) then
  local retry = 1
  if minute >= tonumber(ARGV[1]) then retry = math.max(retry, redis.call('TTL', KEYS[1])) end
  if hour >= tonumber(ARGV[2]) then retry = math.max(retry, redis.call('TTL', KEYS[2])) end
  return {0, retry}
end
local m = redis.call('INCR', KEYS[1])
if m == 1 then redis.call('EXPIRE', KEYS[1], 60) end
local h = redis.call('INCR', KEYS[2])
if h == 1 then redis.call('EXPIRE', KEYS[2], 3600) end
return {1, 0}
`;

export type RateLimitResult = { allowed: boolean; retryAfter: number };

export async function limitCustomerSearch(apiKey: string): Promise<RateLimitResult> {
  const url = process.env.UNIFY_REDIS_REST_URL;
  const token = process.env.UNIFY_REDIS_REST_TOKEN;
  if (!url || !token || !/^https:\/\//.test(url)) {
    throw new Error('Customer rate limiter is not configured');
  }

  // Never store keys, IPs, customer names, or phone numbers in Redis.
  const clientId = createHash('sha256').update(apiKey).digest('hex').slice(0, 32);
  const payload = ['EVAL', LUA, '2', `unify:customers:${clientId}:minute`, `unify:customers:${clientId}:hour`, '30', '300'];
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 3000);
  try {
    const response = await fetch(url, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      cache: 'no-store',
      signal: controller.signal,
    });
    if (!response.ok) throw new Error(`Redis HTTP ${response.status}`);
    const body: unknown = await response.json();
    if (!body || typeof body !== 'object' || !('result' in body)) throw new Error('Unexpected Redis response');
    const result = (body as { result: unknown }).result;
    if (!Array.isArray(result) || result.length !== 2 || ![0, 1].includes(Number(result[0]))) {
      throw new Error('Unexpected rate limiter result');
    }
    return { allowed: Number(result[0]) === 1, retryAfter: Math.max(1, Number(result[1]) || 1) };
  } finally {
    clearTimeout(timeout);
  }
}
