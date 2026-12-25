import type { Via } from '@devconnect/shared';
import type { AccessTokenClaims } from '../modules/auth/tokens';

// Teaches TypeScript about the properties our middleware adds to requests.
declare global {
  namespace Express {
    interface Request {
      /** Who is calling. Set by middleware/authenticate.ts; undefined on public routes. */
      auth?: AccessTokenClaims;
      /** How the request got here. Set by middleware/gate.ts when a proxy secret is configured. */
      via?: Via;
    }
  }
}

export {};
