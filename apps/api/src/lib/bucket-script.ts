import { type CommandParser, defineScript } from '@redis/client';
import type { Bucket } from './memory-buckets';

/**
 * The same token buckets as in memory-buckets.ts, in Redis: all buckets of one request in one script.
 * Redis runs a script without letting any other command in between, so two API instances can't both
 * take the last token, and nothing is taken unless every bucket allows it. The time is Redis' own.
 *
 * Returns how long each bucket makes the caller wait, in ms: all 0 when the tokens were taken. A key
 * expires when its bucket is full again: a full bucket and an unknown one are the same.
 */
const SCRIPT = `
local time = redis.call('TIME')
local now = time[1] * 1000 + math.floor(time[2] / 1000)
local full_at, waits, refused = {}, {}, false
for i, key in ipairs(KEYS) do
  local interval, capacity = tonumber(ARGV[2 * i - 1]), tonumber(ARGV[2 * i])
  full_at[i] = math.max(tonumber(redis.call('GET', key) or 0), now) + interval
  waits[i] = math.ceil(math.max(full_at[i] - now - capacity * interval, 0))
  if waits[i] > 0 then refused = true end
end
if not refused then
  for i, key in ipairs(KEYS) do redis.call('SET', key, full_at[i], 'PX', full_at[i] - now) end
end
return waits
`;

export const takeFromBucketsScript = defineScript({
  SCRIPT,
  parseCommand(parser: CommandParser, buckets: readonly Bucket[]) {
    parser.pushKeysLength(buckets.map((bucket) => bucket.key));
    parser.push(
      ...buckets.flatMap((bucket) => [String(bucket.intervalMs), String(bucket.capacity)]),
    );
  },
  transformReply: (waits: number[]): number[] => waits,
});
