import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { AuthService } from '@roomtrace/auth';

process.env.NODE_ENV = 'test';
process.env.JWT_ACCESS_SECRET = 'test_access_secret_key_for_ci_min_32_bytes!';
process.env.JWT_REFRESH_SECRET = 'test_refresh_secret_key_for_ci_min_32_bytes!';

describe('LockPoint API Authentication, RBAC & Tenant Isolation', () => {
  let app: any;
  let tenantAToken = '';
  let tenantARoomId = '';
  let tenantBToken = '';

  before(async () => {
    const { buildServer } = await import('../../apps/api/src/server');
    app = await buildServer();
    await app.ready();
  });

  after(async () => {
    await app.close();
  });

  it('rejects unauthenticated requests to protected endpoints with 401', async () => {
    const meRes = await app.inject({ method: 'GET', url: '/api/v1/auth/me' });
    assert.equal(meRes.statusCode, 401);

    const roomsRes = await app.inject({ method: 'GET', url: '/api/v1/rooms' });
    assert.equal(roomsRes.statusCode, 401);

    const statsRes = await app.inject({ method: 'GET', url: '/api/v1/admin/stats' });
    assert.equal(statsRes.statusCode, 401);
  });

  it('requires valid password verification on login', async () => {
    const reg = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/register',
      payload: {
        email: 'owner-a@lockpoint.test',
        password: 'StrongPassword#2026',
        fullName: 'Tenant Owner A',
      },
    });
    assert.equal(reg.statusCode, 201);
    const regBody = reg.json();
    assert.ok(regBody.data.accessToken);
    assert.equal(regBody.data.user.passwordHash, undefined);
    tenantAToken = regBody.data.accessToken;

    const badLogin = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      payload: { email: 'owner-a@lockpoint.test', password: 'WrongPassword!' },
    });
    assert.equal(badLogin.statusCode, 401);

    const goodLogin = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      payload: { email: 'owner-a@lockpoint.test', password: 'StrongPassword#2026' },
    });
    assert.equal(goodLogin.statusCode, 200);
    assert.equal(goodLogin.json().data.user.passwordHash, undefined);
  });

  it('rejects malformed input with 400 and enforces tenant ownership (403) across rooms', async () => {
    const invalidRoom = await app.inject({
      method: 'POST',
      url: '/api/v1/rooms',
      headers: { authorization: `Bearer ${tenantAToken}` },
      payload: { name: '' },
    });
    assert.equal(invalidRoom.statusCode, 400);

    const createRoom = await app.inject({
      method: 'POST',
      url: '/api/v1/rooms',
      headers: { authorization: `Bearer ${tenantAToken}` },
      payload: { name: 'Secure Lab A', floor: '2nd', building: 'HQ' },
    });
    assert.equal(createRoom.statusCode, 201);
    tenantARoomId = createRoom.json().data.id;

    const regB = await app.inject({
      method: 'POST',
      url: '/api/v1/auth/register',
      payload: {
        email: 'owner-b@lockpoint.test',
        password: 'StrongPassword#2026',
        fullName: 'Tenant Owner B',
      },
    });
    assert.equal(regB.statusCode, 201);
    tenantBToken = regB.json().data.accessToken;

    // Tenant B attempting cross-tenant read/delete/scan must be denied with 403
    const crossRead = await app.inject({
      method: 'GET',
      url: `/api/v1/rooms/${tenantARoomId}`,
      headers: { authorization: `Bearer ${tenantBToken}` },
    });
    assert.equal(crossRead.statusCode, 403);

    const crossDelete = await app.inject({
      method: 'DELETE',
      url: `/api/v1/rooms/${tenantARoomId}`,
      headers: { authorization: `Bearer ${tenantBToken}` },
    });
    assert.equal(crossDelete.statusCode, 403);

    const crossMovements = await app.inject({
      method: 'GET',
      url: `/api/v1/rooms/${tenantARoomId}/movements`,
      headers: { authorization: `Bearer ${tenantBToken}` },
    });
    assert.equal(crossMovements.statusCode, 403);
  });

  it('fails closed in production when JWT secrets are missing', () => {
    const prevEnv = process.env.NODE_ENV;
    const prevAccess = process.env.JWT_ACCESS_SECRET;
    process.env.NODE_ENV = 'production';
    delete process.env.JWT_ACCESS_SECRET;
    assert.throws(() => new AuthService(undefined, 'long_enough_refresh_secret_value_32chars!'));
    process.env.NODE_ENV = prevEnv;
    process.env.JWT_ACCESS_SECRET = prevAccess;
  });
});
