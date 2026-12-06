import { FastifyInstance, FastifyPluginOptions } from 'fastify';
import { getDatabase } from '@roomtrace/database';
import { assertRoomOwnership, requireAuth, requireRole } from '../middleware/auth';

export async function objectsRoutes(fastify: FastifyInstance, _opts: FastifyPluginOptions) {
  const db = getDatabase();

  fastify.addHook('preHandler', requireAuth);

  // GET /api/v1/rooms/:roomId/objects
  fastify.get('/rooms/:roomId/objects', async (request, reply) => {
    const { roomId } = request.params as { roomId: string };
    const room = await assertRoomOwnership(roomId, request, reply);
    if (!room) return;

    const objects = await db.findObjectsByRoom(roomId);
    return reply.send({ success: true, data: objects });
  });

  // GET /api/v1/objects/:id
  fastify.get('/objects/:id', async (request, reply) => {
    const { id } = request.params as { id: string };
    const obj = await db.findObjectById(id);
    if (!obj) {
      return reply.code(404).send({
        success: false,
        error: { code: 'OBJECT_NOT_FOUND', message: `Object ${id} not found` },
      });
    }

    const room = await assertRoomOwnership(obj.roomId, request, reply);
    if (!room) return;

    const movements = await db.findMovementsByObject(id);
    return reply.send({
      success: true,
      data: {
        ...obj,
        movements,
      },
    });
  });

  // PATCH /api/v1/objects/:id
  fastify.patch('/objects/:id', { preHandler: [requireRole('MEMBER')] }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const body = (request.body || {}) as Record<string, unknown>;
    const userDefinedName = typeof body.userDefinedName === 'string' ? body.userDefinedName.trim() : '';

    if (userDefinedName.length < 1 || userDefinedName.length > 120) {
      return reply.code(400).send({
        success: false,
        error: { code: 'INVALID_INPUT', message: 'userDefinedName must be between 1 and 120 characters' },
      });
    }

    const obj = await db.findObjectById(id);
    if (!obj) {
      return reply.code(404).send({
        success: false,
        error: { code: 'OBJECT_NOT_FOUND', message: `Object ${id} not found` },
      });
    }

    const room = await assertRoomOwnership(obj.roomId, request, reply);
    if (!room) return;

    const updated = await db.updateObjectName(id, userDefinedName);
    return reply.send({ success: true, data: updated });
  });

  // GET /api/v1/objects/:id/movements
  fastify.get('/objects/:id/movements', async (request, reply) => {
    const { id } = request.params as { id: string };
    const obj = await db.findObjectById(id);
    if (!obj) {
      return reply.code(404).send({
        success: false,
        error: { code: 'OBJECT_NOT_FOUND', message: `Object ${id} not found` },
      });
    }

    const room = await assertRoomOwnership(obj.roomId, request, reply);
    if (!room) return;

    const movements = await db.findMovementsByObject(id);
    return reply.send({ success: true, data: movements });
  });
}
