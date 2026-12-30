function checkRateLimit(bucket, key, { windowMs = 600000, max = 30, maxEntries = 10000 } = {}) {
  const now = Date.now();
  let entry = bucket.get(key);
  if (entry && entry.until <= now) {
    bucket.delete(key);
    entry = null;
  }
  if (!entry) {
    if (bucket.size >= maxEntries) {
      for (const [k, v] of bucket) {
        if (v.until <= now) bucket.delete(k);
      }
      while (bucket.size >= maxEntries) {
        const oldestKey = bucket.keys().next().value;
        if (oldestKey === undefined) break;
        bucket.delete(oldestKey);
      }
    }
    entry = { until: now + windowMs, count: 0 };
    bucket.set(key, entry);
  }
  entry.count += 1;
  return {
    allowed: entry.count <= max,
    count: entry.count,
    remaining: Math.max(0, max - entry.count),
    resetAt: entry.until,
  };
}

function createRateLimiter({
  windowMs = 600000,
  max = 30,
  maxEntries = 10000,
  keyFn = (req) => req.ip || 'unknown',
  message = 'Try again later.',
  onLimit,
} = {}) {
  const bucket = new Map();
  return function rateLimitMiddleware(req, res, next) {
    const key = String(keyFn(req) || 'unknown');
    const result = checkRateLimit(bucket, key, { windowMs, max, maxEntries });
    if (!result.allowed) {
      if (typeof onLimit === 'function') return onLimit(req, res, result);
      return res.status(429).json({ error: message });
    }
    next();
  };
}

module.exports = { createRateLimiter, checkRateLimit };
