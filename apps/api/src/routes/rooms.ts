import { FastifyInstance, FastifyPluginOptions } from 'fastify';
import { getDatabase } from '@roomtrace/database';
import { assertRoomOwnership, requireAuth, requireRole } from '../middleware/auth';

export async function roomsRoutes(fastify: FastifyInstance, _opts: FastifyPluginOptions) {
  const db = getDatabase();

  fastify.addHook('preHandler', requireAuth);

  // GET /api/v1/rooms
  fastify.get('/', async (request, reply) => {
    const rooms = await db.findRoomsByOrg(request.authUser!.organizationId);
    return reply.send({
      success: true,
      data: rooms,
    });
  });

  // GET /api/v1/rooms/:id
  fastify.get('/:id', async (request, reply) => {
    const { id } = request.params as { id: string };
    const room = await assertRoomOwnership(id, request, reply);
    if (!room) return;

    const scans = await db.findScansByRoom(id);
    const objects = await db.findObjectsByRoom(id);

    return reply.send({
      success: true,
      data: {
        ...room,
        scans,
        objects,
      },
    });
  });

  // POST /api/v1/rooms
  fastify.post('/', { preHandler: [requireRole('MEMBER')] }, async (request, reply) => {
    const body = (request.body || {}) as Record<string, unknown>;
    const name = typeof body.name === 'string' ? body.name.trim() : '';
    const floor = typeof body.floor === 'string' ? body.floor.trim() : '1st Floor';
    const building = typeof body.building === 'string' ? body.building.trim() : 'Main Building';

    if (name.length < 1 || name.length > 120) {
      return reply.code(400).send({
        success: false,
        error: { code: 'INVALID_INPUT', message: 'Room name must be between 1 and 120 characters' },
      });
    }
    if (floor.length > 80 || building.length > 120) {
      return reply.code(400).send({
        success: false,
        error: { code: 'INVALID_INPUT', message: 'Floor or building exceeds maximum length' },
      });
    }

    const rawDims = (body.dimensions || { width: 5.0, height: 2.8, depth: 6.0 }) as Record<string, unknown>;
    const width = Number(rawDims.width);
    const height = Number(rawDims.height);
    const depth = Number(rawDims.depth);
    if (
      !Number.isFinite(width) || width <= 0 || width > 500 ||
      !Number.isFinite(height) || height <= 0 || height > 100 ||
      !Number.isFinite(depth) || depth <= 0 || depth > 500
    ) {
      return reply.code(400).send({
        success: false,
        error: { code: 'INVALID_INPUT', message: 'Room dimensions must be finite positive numbers' },
      });
    }

    const room = await db.createRoom({
      organizationId: request.authUser!.organizationId,
      name,
      floor,
      building,
      dimensions: { width, height, depth },
    });

    return reply.code(201).send({
      success: true,
      data: room,
    });
  });

  // DELETE /api/v1/rooms/:id
  fastify.delete('/:id', { preHandler: [requireRole('ADMIN')] }, async (request, reply) => {
    const { id } = request.params as { id: string };
    const room = await assertRoomOwnership(id, request, reply);
    if (!room) return;

    const success = await db.deleteRoom(id);
    return reply.send({
      success,
      data: { id, deleted: success },
    });
  });
}
