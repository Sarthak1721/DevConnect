'use client';

import { apiSuccessSchema, healthStatusSchema } from '@devconnect/shared';
import { useEffect, useState } from 'react';
import { durationWords } from '@/lib/time-words';

const healthResponseSchema = apiSuccessSchema(healthStatusSchema);

/** How long the API has been up, in seconds; null when it doesn't answer as it should. */
async function getUptime(signal: AbortSignal): Promise<number | null> {
  const response = await fetch('/api/v1/health', { signal, cache: 'no-store' });
  // When the API isn't running, the Next.js proxy itself answers with a 5xx.
  if (!response.ok) return null;
  const parsed = healthResponseSchema.safeParse(await response.json());
  return parsed.success ? parsed.data.data.uptimeSeconds : null;
}

/**
 * One sentence about the API, asked for by the browser through this site (GET /api/v1/health). The question also
 * wakes an API that sleeps after a quiet spell, so it's ready when someone goes on from the start page.
 */
export function ApiStatus() {
  const [text, setText] = useState('Asking the API…');

  useEffect(() => {
    const controller = new AbortController();
    getUptime(controller.signal)
      .catch(() => null)
      .then((uptime) => {
        if (controller.signal.aborted) return; // the page was left
        setText(
          uptime === null
            ? 'The API doesn’t answer right now.'
            : `API online, up for ${durationWords(uptime)}.`,
        );
      });
    return () => controller.abort();
  }, []);

  return <span role="status">{text}</span>;
}
