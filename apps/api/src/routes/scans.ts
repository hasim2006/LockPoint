import { FastifyInstance, FastifyPluginOptions } from 'fastify';
import { getDatabase } from '@roomtrace/database';
import { ScanProcessorService } from '../processor/scan-processor';
import { ScanProcessingJobPayload } from '@roomtrace/types';
import { assertRoomOwnership, requireAuth, requireRole } from '../middleware/auth';

export async function scansRoutes(fastify: FastifyInstance, _opts: FastifyPluginOptions) {
  const db = getDatabase();
  const processor = new ScanProcessorService();

  fastify.addHook('preHandler', requireAuth);

  // GET /api/v1/rooms/:roomId/scans
  fastify.get('/rooms/:roomId/scans', async (request, reply) => {
    const { roomId } = request.params as { roomId: string };
    const room = await assertRoomOwnership(roomId, request, reply);
    if (!room) return;

    const scans = await db.findScansByRoom(roomId);
    return reply.send({ success: true, data: scans });
  });

  // GET /api/v1/scans/:id
  fastify.get('/scans/:id', async (request, reply) => {
    const { id } = request.params as { id: string };
    const scan = await db.findScanById(id);
    if (!scan) {
      return reply.code(404).send({
        success: false,
        error: { code: 'SCAN_NOT_FOUND', message: `Scan ${id} not found` },
      });
    }

    const room = await assertRoomOwnership(scan.roomId, request, reply);
    if (!room) return;

    const instances = await db.findInstancesByScan(id);
    const movements = await db.findMovementsByScan(id);

    return reply.send({
      success: true,
      data: {
        ...scan,
        instances,
        movements,
      },
    });
  });

  // POST /api/v1/rooms/:roomId/scans
  fastify.post('/rooms/:roomId/scans', { preHandler: [requireRole('MEMBER')] }, async (request, reply) => {
    const { roomId } = request.params as { roomId: string };
    const body = (request.body || {}) as Partial<ScanProcessingJobPayload>;

    const room = await assertRoomOwnership(roomId, request, reply);
    if (!room) return;

    if (body.scanType && body.scanType !== 'BASELINE' && body.scanType !== 'REPEAT') {
      return reply.code(400).send({
        success: false,
        error: { code: 'INVALID_INPUT', message: 'scanType must be BASELINE or REPEAT' },
      });
    }

    const scanType = body.scanType || (room.baselineScanId ? 'REPEAT' : 'BASELINE');
    const scan = await db.createScan({
      roomId,
      userId: request.authUser!.userId,
      deviceId: 'dev-web-scanner-01',
      scanType,
      status: 'PROCESSING',
      qualityScore: 88,
      qualityLevel: 'GOOD',
      featureCount: body.keypoints?.length || 420,
      planeCount: body.planes?.length || 4,
      detectedObjectCount: 0,
      trackingLossCount: 0,
      pointCloudUri: `/assets/spatial/${roomId}-scan.ply`,
      planeMeshUri: `/assets/spatial/${roomId}-planes.obj`,
      thumbnailUri: `/assets/thumbnails/${roomId}.webp`,
    });

    const jobPayload: ScanProcessingJobPayload = {
      scanId: scan.id,
      roomId,
      scanType,
      baselineScanId: room.baselineScanId || undefined,
      deviceInfo: body.deviceInfo || {
        model: 'Web Simulator / ARCore Bridge',
        hasLidar: false,
        arEngine: 'SIMULATOR',
      },
      planes: Array.isArray(body.planes) ? body.planes : [],
      keypoints: Array.isArray(body.keypoints) ? body.keypoints : [],
      rawDetections: Array.isArray(body.rawDetections) ? body.rawDetections : undefined,
    };

    const jobId = await db.createProcessingJob(scan.id, jobPayload);

    processor.processScan(jobId, jobPayload).catch((err) => {
      fastify.log.error(`Background scan job ${jobId} failed: ${err.message}`);
    });

    return reply.code(202).send({
      success: true,
      data: {
        scan,
        jobId,
        message: 'Scan created and processing initiated',
      },
    });
  });

  // GET /api/v1/scans/jobs/:jobId/status
  fastify.get('/scans/jobs/:jobId/status', async (request, reply) => {
    const { jobId } = request.params as { jobId: string };
    const job = await db.getProcessingJob(jobId);
    if (!job) {
      return reply.code(404).send({
        success: false,
        error: { code: 'JOB_NOT_FOUND', message: `Job ${jobId} not found` },
      });
    }

    if (job.scanId) {
      const scan = await db.findScanById(job.scanId);
      if (scan) {
        const room = await assertRoomOwnership(scan.roomId, request, reply);
        if (!room) return;
      }
    }

    return reply.send({ success: true, data: job });
  });
}
