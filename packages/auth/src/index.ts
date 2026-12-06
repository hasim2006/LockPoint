import crypto from 'crypto';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { Role } from '@roomtrace/types';

export interface TokenPayload {
  userId: string;
  email: string;
  role: Role;
  organizationId: string;
}

export interface AuthTokens {
  accessToken: string;
  refreshToken: string;
  expiresIn: number;
}

const MIN_SECRET_LENGTH = 32;

const globalForSecrets = globalThis as unknown as {
  __lockpointRuntimeSecrets?: Record<string, string>;
};

function resolveJwtSecret(explicitSecret: string | undefined, envVarName: string): string {
  const candidate = (explicitSecret || process.env[envVarName] || '').trim();
  if (candidate.length >= MIN_SECRET_LENGTH) {
    return candidate;
  }

  if (process.env.NODE_ENV === 'production') {
    throw new Error(
      `Security configuration error: ${envVarName} must be set to a random string of at least ${MIN_SECRET_LENGTH} characters in production.`
    );
  }

  if (!globalForSecrets.__lockpointRuntimeSecrets) {
    globalForSecrets.__lockpointRuntimeSecrets = {};
  }
  if (!globalForSecrets.__lockpointRuntimeSecrets[envVarName]) {
    globalForSecrets.__lockpointRuntimeSecrets[envVarName] = crypto.randomBytes(48).toString('hex');
  }
  return globalForSecrets.__lockpointRuntimeSecrets[envVarName];
}

export class AuthService {
  private readonly accessSecret: string;
  private readonly refreshSecret: string;

  constructor(accessSecret?: string, refreshSecret?: string) {
    this.accessSecret = resolveJwtSecret(accessSecret, 'JWT_ACCESS_SECRET');
    this.refreshSecret = resolveJwtSecret(refreshSecret, 'JWT_REFRESH_SECRET');
  }

  async hashPassword(password: string): Promise<string> {
    const rounds = parseInt(process.env.PASSWORD_SALT_ROUNDS || '12', 10);
    const safeRounds = Number.isFinite(rounds) && rounds >= 10 && rounds <= 14 ? rounds : 12;
    return bcrypt.hash(password, safeRounds);
  }

  async verifyPassword(password: string, hash: string): Promise<boolean> {
    if (!password || !hash) return false;
    return bcrypt.compare(password, hash);
  }

  generateTokens(payload: TokenPayload): AuthTokens {
    const accessToken = jwt.sign(payload, this.accessSecret, {
      algorithm: 'HS256',
      expiresIn: '1h',
    });
    const refreshToken = jwt.sign(
      { userId: payload.userId },
      this.refreshSecret,
      { algorithm: 'HS256', expiresIn: '7d' }
    );

    return {
      accessToken,
      refreshToken,
      expiresIn: 3600,
    };
  }

  verifyAccessToken(token: string): TokenPayload {
    try {
      const decoded = jwt.verify(token, this.accessSecret, {
        algorithms: ['HS256'],
      }) as TokenPayload;
      if (!decoded?.userId || !decoded?.organizationId || !decoded?.role) {
        throw new Error('INVALID_TOKEN');
      }
      return decoded;
    } catch {
      throw new Error('INVALID_TOKEN');
    }
  }

  verifyRefreshToken(token: string): { userId: string } {
    try {
      const decoded = jwt.verify(token, this.refreshSecret, {
        algorithms: ['HS256'],
      }) as { userId?: string };
      if (!decoded?.userId) {
        throw new Error('INVALID_REFRESH_TOKEN');
      }
      return { userId: decoded.userId };
    } catch {
      throw new Error('INVALID_REFRESH_TOKEN');
    }
  }

  /**
   * RBAC Hierarchy: OWNER > ADMIN > MEMBER > VIEWER
   */
  hasPermission(userRole: Role, requiredRole: Role): boolean {
    const hierarchy: Record<Role, number> = {
      OWNER: 4,
      ADMIN: 3,
      MEMBER: 2,
      VIEWER: 1,
    };
    return hierarchy[userRole] >= hierarchy[requiredRole];
  }
}
