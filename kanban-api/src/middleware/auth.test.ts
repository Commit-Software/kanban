import { describe, it, expect, beforeAll } from 'vitest';
import express from 'express';
import { initializeDb } from '../db/index.js';
import { createUser } from '../services/users.js';
import { generateTokens } from '../services/auth.js';
import { requireAuth } from './auth.js';
import type { User } from '../models/user.js';

// requireAuth depends on the JWT secret; tests run with a random secret per
// process, so sign tokens with the same in-process auth service.
let testUser: User;

beforeAll(async () => {
  await initializeDb();
  testUser = (await createUser({
    email: 'auth-middleware@test.local',
    password: 'test-password-123',
    role: 'user',
  })).user!;
});

const makeApp = (handler: (req: express.Request, res: express.Response) => void) => {
  const app = express();
  app.get('/probe', requireAuth, handler);
  return app;
};

const request = async (app: express.Express, path: string, token: string | undefined): Promise<{ status: number; body: unknown }> => {
  const server = app.listen(0);
  try {
    const port = (server.address() as { port: number }).port;
    const headers: Record<string, string> = {};
    if (token !== undefined) headers.Authorization = token;
    const res = await fetch(`http://127.0.0.1:${port}${path}`, { headers });
    const body = await res.json().catch(() => null);
    return { status: res.status, body };
  } finally {
    server.close();
  }
};

describe('requireAuth Authorization header handling', () => {
  it('should accept a standard Bearer token', async () => {
    const app = makeApp((req, res) => res.json({ email: req.user?.email }));
    const { accessToken } = generateTokens(testUser);
    const { status, body } = await request(app, '/probe', `Bearer ${accessToken}`);
    expect(status).toBe(200);
    expect(body).toEqual({ email: testUser.email });
  });

  it('should reject a request with no Authorization header', async () => {
    const app = makeApp((_req, res) => res.json({ ok: true }));
    const { status, body } = await request(app, '/probe', undefined);
    expect(status).toBe(401);
    expect(body).toEqual({ error: 'Authentication required' });
  });

  it('should reject a token that fails verification', async () => {
    const app = makeApp((_req, res) => res.json({ ok: true }));
    const { status } = await request(app, '/probe', 'Bearer ***');
    expect(status).toBe(401);
  });

  it('should accept a bare token without the Bearer prefix', async () => {
    const app = makeApp((req, res) => res.json({ email: req.user?.email }));
    const { accessToken } = generateTokens(testUser);
    const { status, body } = await request(app, '/probe', accessToken);
    expect(status).toBe(200);
    expect(body).toEqual({ email: testUser.email });
  });

  it('should reject a token whose own bytes were damaged in transit (no repair attempt)', async () => {
    // A token whose payload/signature bytes are truncated is no longer a
    // valid JWT. The middleware must NOT try to "repair" it (re-attaching a
    // fabricated header would downgrade verification to alg:none); it simply
    // fails signature verification and is rejected.
    const app = makeApp((_req, res) => res.json({ ok: true }));
    const { accessToken } = generateTokens(testUser);
    const damaged = `Bearer ${accessToken.slice(0, accessToken.length - 10)}`;
    const { status } = await request(app, '/probe', damaged);
    expect(status).toBe(401);
  });

  it('should accept a Bearer token with trailing whitespace a proxy may add', async () => {
    // A proxy that appends stray whitespace to the header value should not
    // break verification — the middleware trims before verifying.
    const app = makeApp((req, res) => res.json({ email: req.user?.email }));
    const { accessToken } = generateTokens(testUser);
    const { status, body } = await request(app, '/probe', `Bearer ${accessToken}   `);
    expect(status).toBe(200);
    expect(body).toEqual({ email: testUser.email });
  });

  it('should accept a bare token with leading whitespace a proxy may add', async () => {
    const app = makeApp((req, res) => res.json({ email: req.user?.email }));
    const { accessToken } = generateTokens(testUser);
    const { status, body } = await request(app, '/probe', `  ${accessToken}  `);
    expect(status).toBe(200);
    expect(body).toEqual({ email: testUser.email });
  });

  it('should reject a header value that is only whitespace', async () => {
    const app = makeApp((_req, res) => res.json({ ok: true }));
    const { status } = await request(app, '/probe', '   ');
    expect(status).toBe(401);
  });
});

describe('requireAuth user context', () => {
  it('should set req.user from the verified token payload', async () => {
    const app = makeApp((req, res) =>
      res.json({ id: req.user?.id, role: req.user?.role })
    );
    const { accessToken } = generateTokens(testUser);
    const { status, body } = await request(app, '/probe', `Bearer ${accessToken}`);
    expect(status).toBe(200);
    expect(body).toEqual({ id: testUser.id, role: testUser.role });
  });
});
