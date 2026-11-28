import { afterAll, describe, expect, it } from 'vitest';

import { buildApp } from '../src/app.js';
import { envSchema } from '../src/config/env.js';

const env = envSchema.parse({ NODE_ENV: 'test', LOG_LEVEL: 'silent' });

describe('server boot', () => {
  const built = buildApp({ env });

  afterAll(async () => {
    const { close } = await built;
    await close();
  });

  it('answers /healthz with 200', async () => {
    const { app } = await built;
    const res = await app.inject({ method: 'GET', url: '/healthz' });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ status: 'ok' });
  });

  it('answers /readyz 503 before ready, 200 after', async () => {
    const { app, ctx } = await built;
    const before = await app.inject({ method: 'GET', url: '/readyz' });
    expect(before.statusCode).toBe(503);
    ctx.ready = true;
    const after = await app.inject({ method: 'GET', url: '/readyz' });
    expect(after.statusCode).toBe(200);
  });

  it('exposes prometheus metrics', async () => {
    const { app } = await built;
    const res = await app.inject({ method: 'GET', url: '/metrics' });
    expect(res.statusCode).toBe(200);
    expect(res.body).toContain('party_rooms_active');
  });

  it('rejects env with wrong types', () => {
    expect(envSchema.safeParse({ PORT: 'abc' }).success).toBe(false);
    expect(envSchema.safeParse({ NODE_ENV: 'staging' }).success).toBe(false);
  });
});
