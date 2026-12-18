import { describe, expect, it } from 'vitest';
import { databaseUnreachableHint, redisUnreachableHint } from './startup-hints';

describe('unreachable hints', () => {
  it.each([
    ['database', databaseUnreachableHint, 'DATABASE_URL'],
    ['Redis', redisUnreachableHint, 'REDIS_URL'],
  ] as const)('in production, the %s hint names the variable, not Docker', (_, hint, variable) => {
    const message = hint('production');

    expect(message).toContain(variable);
    expect(message).toContain('docs/deployment.md');
    expect(message).not.toMatch(/Docker|infra:up/);
  });

  it.each([
    ['database', databaseUnreachableHint],
    ['Redis', redisUnreachableHint],
  ] as const)('locally, the %s hint still says how to start the containers', (_, hint) => {
    expect(hint('development')).toContain('pnpm infra:up');
    expect(hint('test')).toContain('pnpm infra:up');
  });
});
