import { FastifyReply, FastifyRequest } from 'fastify';
import { AuthService, TokenPayload } from '@roomtrace/auth';
import { getDatabase } from '@roomtrace/database';
import { Role, Room } from '@roomtrace/types';

declare module 'fastify' {
  interface FastifyRequest {
    authUser?: TokenPayload;
  }
}

let sharedAuthService: AuthService | null = null;

export function getAuthService(): AuthService {
  if (!sharedAuthService) {
    sharedAuthService = new AuthService();
  }
  return sharedAuthService;
}

export async function requireAuth(request: FastifyRequest, reply: FastifyReply) {
  const authHeader = request.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return reply.code(401).send({
      success: false,
      error: { code: 'UNAUTHORIZED', message: 'Authentication required' },
    });
  }

  const token = authHeader.slice('Bearer '.length).trim();
  if (!token) {
    return reply.code(401).send({
      success: false,
      error: { code: 'UNAUTHORIZED', message: 'Missing bearer token' },
    });
  }

  try {
    request.authUser = getAuthService().verifyAccessToken(token);
  } catch {
    return reply.code(401).send({
      success: false,
      error: { code: 'UNAUTHORIZED', message: 'Invalid or expired token' },
    });
  }
}

export function requireRole(minimumRole: Role) {
  return async (request: FastifyRequest, reply: FastifyReply) => {
    if (!request.authUser) {
      return reply.code(401).send({
        success: false,
        error: { code: 'UNAUTHORIZED', message: 'Authentication required' },
      });
    }

    if (!getAuthService().hasPermission(request.authUser.role, minimumRole)) {
      return reply.code(403).send({
        success: false,
        error: { code: 'FORBIDDEN', message: 'Insufficient permissions' },
      });
    }
  };
}

export async function assertRoomOwnership(
  roomId: string,
  request: FastifyRequest,
  reply: FastifyReply
): Promise<Room | null> {
  const db = getDatabase();
  const room = await db.findRoomById(roomId);
  if (!room) {
    reply.code(404).send({
      success: false,
      error: { code: 'ROOM_NOT_FOUND', message: `Room ${roomId} not found` },
    });
    return null;
  }

  if (!request.authUser || room.organizationId !== request.authUser.organizationId) {
    reply.code(403).send({
      success: false,
      error: { code: 'FORBIDDEN', message: 'You do not have access to this room' },
    });
    return null;
  }

  return room;
}
