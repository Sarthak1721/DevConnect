import { z } from 'zod';

/**
 * Runs in the browser before any other code of ours. Zod can compile schemas into faster functions, with
 * eval, which our Content-Security-Policy forbids (docs/adr/0033). It notices and does without, but
 * only after trying, and each try is a red line in the console. This tells it not to try.
 */
z.config({ jitless: true });
