import { FastifyInstance, FastifyPluginOptions } from 'fastify';
import { getDatabase } from '@roomtrace/database';
import { getAuthService, requireAuth } from '../middleware/auth';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export async function authRoutes(fastify: FastifyInstance, _opts: FastifyPluginOptions) {
  const db = getDatabase();
  const auth = getAuthService();

  // POST /api/v1/auth/register
  fastify.post('/register', async (request, reply) => {
    const body = (request.body || {}) as Record<string, unknown>;
    const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
    const password = typeof body.password === 'string' ? body.password : '';
    const fullName = typeof body.fullName === 'string' ? body.fullName.trim() : '';

    if (!EMAIL_RE.test(email) || email.length > 254) {
      return reply.code(400).send({
        success: false,
        error: { code: 'INVALID_INPUT', message: 'A valid email address is required' },
      });
    }
    if (password.length < 8 || password.length > 128) {
      return reply.code(400).send({
        success: false,
        error: { code: 'INVALID_INPUT', message: 'Password must be between 8 and 128 characters' },
      });
    }
    if (fullName.length < 2 || fullName.length > 120) {
      return reply.code(400).send({
        success: false,
        error: { code: 'INVALID_INPUT', message: 'Full name must be between 2 and 120 characters' },
      });
    }

    const existing = await db.findUserByEmail(email);
    if (existing) {
      return reply.code(409).send({
        success: false,
        error: { code: 'USER_EXISTS', message: 'An account with this email already exists' },
      });
    }

    const org = await db.createOrganization({
      name: `${fullName}'s Workspace`,
      slug: `org-${Math.random().toString(36).substring(2, 8)}`,
      plan: 'PRO',
      maxRooms: 10,
      maxScansPerMonth: 100,
    });

    const passwordHash = await auth.hashPassword(password);
    const user = await db.createUser(
      {
        email,
        fullName,
        role: 'OWNER',
        organizationId: org.id,
      },
      passwordHash
    );

    const tokens = auth.generateTokens({
      userId: user.id,
      email: user.email,
      role: user.role,
      organizationId: user.organizationId,
    });

    return reply.code(201).send({
      success: true,
      data: { user, ...tokens },
    });
  });

  // POST /api/v1/auth/login
  fastify.post('/login', async (request, reply) => {
    const body = (request.body || {}) as Record<string, unknown>;
    const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
    const password = typeof body.password === 'string' ? body.password : '';

    if (!EMAIL_RE.test(email) || !password || password.length > 128) {
      return reply.code(400).send({
        success: false,
        error: { code: 'INVALID_CREDENTIALS', message: 'Valid email and password are required' },
      });
    }

    const credentials = await db.findUserCredentialsByEmail(email);
    if (!credentials) {
      return reply.code(401).send({
        success: false,
        error: { code: 'INVALID_CREDENTIALS', message: 'Invalid email or password' },
      });
    }

    const passwordValid = await auth.verifyPassword(password, credentials.passwordHash);
    if (!passwordValid) {
      return reply.code(401).send({
        success: false,
        error: { code: 'INVALID_CREDENTIALS', message: 'Invalid email or password' },
      });
    }

    const { passwordHash: _ignoredHash, ...safeUser } = credentials;
    const tokens = auth.generateTokens({
      userId: safeUser.id,
      email: safeUser.email,
      role: safeUser.role,
      organizationId: safeUser.organizationId,
    });

    return reply.send({
      success: true,
      data: { user: safeUser, ...tokens },
    });
  });

  // GET /api/v1/auth/me
  fastify.get('/me', { preHandler: [requireAuth] }, async (request, reply) => {
    const user = await db.findUserById(request.authUser!.userId);
    if (!user) {
      return reply.code(401).send({
        success: false,
        error: { code: 'UNAUTHORIZED', message: 'User account no longer exists' },
      });
    }
    return reply.send({ success: true, data: user });
  });
}
