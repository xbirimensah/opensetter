/**
 * Fixed-window request counter in Redis. Redis down means no limit rather
 * than an outage, like the other request limits in this app.
 */

import { getRedisConnection } from "@/lib/queue/client";

export async function withinWindowLimit(
  bucket: string,
  limit: number,
  windowSeconds: number,
  now: Date = new Date()
): Promise<boolean> {
  try {
    const key = `ratelimit:${bucket}:${Math.floor(now.getTime() / (windowSeconds * 1000))}`;
    const redis = getRedisConnection();
    const count = await redis.incr(key);
    if (count === 1) await redis.expire(key, windowSeconds + 10);
    return count <= limit;
  } catch {
    return true;
  }
}
