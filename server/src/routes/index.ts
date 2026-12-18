import { Router } from 'express';
import { z } from 'zod';
import { asyncHandler } from '../utils/asyncHandler.js';
import { requireAuth } from '../middleware/auth.js';
import { requireRole } from '../middleware/rbac.js';
import { validateBody } from '../middleware/validate.js';
import { createRateLimiter } from '../middleware/rateLimit.js';
import { authController } from '../controllers/authController.js';
import { dashboardController } from '../controllers/dashboardController.js';
import { incidentController } from '../controllers/incidentController.js';
import { webhookController } from '../controllers/webhookController.js';
import { catalogController } from '../controllers/catalogController.js';
import { settingsController } from '../controllers/settingsController.js';
import { sseHub } from '../events/sseHub.js';
import { newId } from '../utils/crypto.js';
import { getDb } from '../db/connection.js';
import { aiRouterService } from '../services/aiRouterService.js';

const router = Router();

const authLimiter = createRateLimiter({ windowMs: 60_000, max: 30, keyPrefix: 'auth' });
const webhookLimiter = createRateLimiter({ windowMs: 60_000, max: 180, keyPrefix: 'webhook' });
const apiLimiter = createRateLimiter({ windowMs: 60_000, max: 300, keyPrefix: 'api' });

// ─── Health & OpenAPI Spec ───
router.get('/health', (_req, res) => {
  try {
    getDb().prepare('SELECT 1').get();
    res.json({
      status: 'ok',
      service: 'sentinelops-api',
      version: '1.1.0',
      aiMode: aiRouterService.getMode(),
      uptimeSec: Math.round(process.uptime()),
      timestamp: new Date().toISOString(),
    });
  } catch (err) {
    res.status(503).json({ status: 'error', message: (err as Error).message });
  }
});

router.get('/openapi.json', (_req, res) => {
  res.json({
    openapi: '3.1.0',
    info: { title: 'SentinelOps API', version: '1.1.0', description: 'AI Incident & Outage Command Center API' },
    paths: {
      '/api/health': { get: { summary: 'Liveness & DB readiness check' } },
      '/api/v1/auth/login': { post: { summary: 'Email/password session login' } },
      '/api/v1/auth/register': { post: { summary: 'Create workspace & admin account' } },
      '/api/v1/auth/demo-login': { post: { summary: '1-click demo workspace login (admin/oncall/viewer)' } },
      '/api/v1/dashboard': { get: { summary: 'Executive SRE KPIs & active incidents' } },
      '/api/v1/incidents': { get: { summary: 'List & FTS5-search incidents' }, post: { summary: 'Create manual incident' } },
      '/api/v1/incidents/{id}': { get: { summary: 'Full incident war-room payload' }, patch: { summary: 'Update severity/assignee/title' } },
      '/api/v1/incidents/{id}/transition': { post: { summary: 'Strict state-machine status transition' } },
      '/api/v1/incidents/{id}/investigate': { post: { summary: 'Queue 3-tier GPT-5.6 Luna→Terra→Sol investigation' } },
      '/api/v1/incidents/{id}/postmortem': { post: { summary: 'Generate blameless postmortem via GPT-5.6 Terra' } },
      '/api/v1/alerts/{id}/occurrences': { get: { summary: 'List preserved per-firing alert occurrence payloads' } },
      '/api/v1/alerts/{id}/split': { post: { summary: 'Split grouped alert into a new incident with optional re-merge guard' } },
      '/api/v1/dedup-exclusions/{id}': { delete: { summary: 'Revoke a split-exclusion re-merge guard' } },
      '/api/v1/webhooks/alerts/{workspaceSlug}': { post: { summary: 'HMAC-SHA256 verified idempotent alert webhook' } },
      '/api/v1/simulator/trigger': { post: { summary: 'Trigger realistic multi-alert production outage' } },
      '/api/v1/telemetry': { get: { summary: 'GPT-5.6 FinOps cost, latency & savings telemetry' } },
      '/api/v1/events/stream': { get: { summary: 'Real-time Server-Sent Events stream' } },
    },
  });
});

// ─── Public Status Page & Public Telemetry Snapshot (for Login 3D Globe) ───
router.get('/v1/public/status/:slug?', asyncHandler(catalogController.publicStatus));
router.get('/v1/public/regions', (_req, res) => {
  const regions = getDb()
    .prepare("SELECT code, name, city, lat, lng, health_status, latency_ms, rps FROM regions WHERE workspace_id = 'ws_acme_cloud_ops' ORDER BY code ASC")
    .all();
  res.json({ regions });
});

// ─── External HMAC-verified Webhook Ingestion ───
const webhookPayloadSchema = z.object({
  source: z.string().min(1).max(64).optional(),
  service: z.string().min(1).max(100).optional(),
  title: z.string().min(3).max(240),
  severity: z.enum(['P0', 'P1', 'P2', 'P3']),
  message: z.string().min(1).max(4000),
  stackTrace: z.string().max(12000).optional(),
  fingerprint: z.string().max(128).optional(),
  idempotencyKey: z.string().max(128).optional(),
  labels: z.record(z.unknown()).optional(),
  tags: z.array(z.string().max(40)).max(10).optional(),
});

router.post(
  '/v1/webhooks/alerts/:workspaceSlug',
  webhookLimiter,
  validateBody(webhookPayloadSchema),
  asyncHandler(webhookController.ingestExternal)
);

// ─── Auth Routes ───
router.post(
  '/v1/auth/register',
  authLimiter,
  validateBody(
    z.object({
      workspaceName: z.string().min(2).max(80),
      name: z.string().min(2).max(80),
      email: z.string().email(),
      password: z.string().min(8).max(128),
    })
  ),
  asyncHandler(authController.register)
);

router.post(
  '/v1/auth/login',
  authLimiter,
  validateBody(z.object({ email: z.string().email(), password: z.string().min(1) })),
  asyncHandler(authController.login)
);

router.post(
  '/v1/auth/demo-login',
  authLimiter,
  validateBody(z.object({ role: z.enum(['admin', 'oncall', 'viewer']).default('admin') })),
  asyncHandler(authController.demoLogin)
);

router.post('/v1/auth/logout', asyncHandler(authController.logout));

// ─── Authenticated API v1 ───
router.use('/v1', apiLimiter, requireAuth);

router.get('/v1/auth/me', asyncHandler(authController.me));

// Real-time SSE stream scoped to user workspace
router.get('/v1/events/stream', (req, res) => {
  sseHub.subscribe(newId(), req.user!.workspaceId, res);
});

router.get('/v1/dashboard', asyncHandler(dashboardController.overview));
router.get('/v1/benchmarks', asyncHandler(dashboardController.benchmarks));
router.get('/v1/telemetry', asyncHandler(dashboardController.telemetry));
router.get('/v1/search', asyncHandler(dashboardController.globalSearch));
router.get('/v1/users', asyncHandler(settingsController.listUsers));

// Incidents
router.get('/v1/incidents', asyncHandler(incidentController.list));
router.post(
  '/v1/incidents',
  requireRole('admin', 'oncall'),
  validateBody(
    z.object({
      title: z.string().min(3).max(240),
      severity: z.enum(['P0', 'P1', 'P2', 'P3']),
      serviceSlug: z.string().optional(),
      message: z.string().min(3).max(4000),
      stackTrace: z.string().max(12000).optional(),
      tags: z.array(z.string().max(40)).max(10).optional(),
    })
  ),
  asyncHandler(incidentController.createManual)
);
router.get('/v1/incidents/:id', asyncHandler(incidentController.getDetail));
router.patch(
  '/v1/incidents/:id',
  requireRole('admin', 'oncall'),
  validateBody(
    z.object({
      severity: z.enum(['P0', 'P1', 'P2', 'P3']).optional(),
      assigneeId: z.string().nullable().optional(),
      title: z.string().min(3).max(240).optional(),
    })
  ),
  asyncHandler(incidentController.update)
);
router.post(
  '/v1/incidents/:id/transition',
  requireRole('admin', 'oncall'),
  validateBody(
    z.object({
      status: z.enum(['triggered', 'acknowledged', 'investigating', 'mitigated', 'resolved']),
      note: z.string().max(600).optional(),
    })
  ),
  asyncHandler(incidentController.transition)
);
router.post(
  '/v1/incidents/:id/notes',
  requireRole('admin', 'oncall'),
  validateBody(z.object({ message: z.string().min(1).max(2000) })),
  asyncHandler(incidentController.addNote)
);
router.post(
  '/v1/incidents/:id/rollback',
  requireRole('admin', 'oncall'),
  validateBody(z.object({ deploymentId: z.string().min(1) })),
  asyncHandler(incidentController.rollback)
);
router.post('/v1/incidents/:id/investigate', requireRole('admin', 'oncall'), asyncHandler(incidentController.runInvestigation));
router.post('/v1/incidents/:id/postmortem', requireRole('admin', 'oncall'), asyncHandler(incidentController.generatePostmortem));
router.post('/v1/incidents/:id/status-draft', requireRole('admin', 'oncall'), asyncHandler(incidentController.draftStatusUpdate));
router.post(
  '/v1/incidents/:id/status-updates',
  requireRole('admin', 'oncall'),
  validateBody(
    z.object({
      title: z.string().min(3).max(200),
      body: z.string().min(5).max(2000),
      statusPhase: z.enum(['investigating', 'identified', 'monitoring', 'resolved', 'maintenance']),
      affectedServices: z.array(z.string()).optional(),
    })
  ),
  asyncHandler(incidentController.publishStatusUpdate)
);

// Explainable Dedup: Alert Occurrences, 1-Click Split & Exclusion Guards
router.get('/v1/alerts/:id/occurrences', asyncHandler(incidentController.listAlertOccurrences));
router.post(
  '/v1/alerts/:id/split',
  requireRole('admin', 'oncall'),
  validateBody(
    z.object({
      reason: z.string().max(400).optional(),
      scope: z.enum(['open_incident', 'permanent_workspace']).default('open_incident'),
      severity: z.enum(['P0', 'P1', 'P2', 'P3']).optional(),
      title: z.string().min(3).max(240).optional(),
      createExclusion: z.boolean().default(true),
    })
  ),
  asyncHandler(incidentController.splitAlert)
);
router.delete('/v1/dedup-exclusions/:id', requireRole('admin', 'oncall'), asyncHandler(incidentController.revokeDedupExclusion));

// Outage Simulator
router.get('/v1/simulator/scenarios', asyncHandler(incidentController.listScenarios));
router.post(
  '/v1/simulator/trigger',
  requireRole('admin', 'oncall'),
  validateBody(z.object({ scenarioId: z.string().min(1) })),
  asyncHandler(incidentController.simulate)
);

// Services & Topology
router.get('/v1/services/topology', asyncHandler(catalogController.topology));
router.get('/v1/services/:id/deployments', asyncHandler(catalogController.serviceDeployments));
router.patch(
  '/v1/services/:id/health',
  requireRole('admin', 'oncall'),
  validateBody(z.object({ healthStatus: z.enum(['healthy', 'degraded', 'outage', 'maintenance']) })),
  asyncHandler(catalogController.updateServiceHealth)
);

// Runbooks
const runbookSchema = z.object({
  serviceId: z.string().nullable().optional(),
  title: z.string().min(3).max(200),
  category: z.string().min(2).max(50).default('mitigation'),
  severityScope: z.string().min(2).max(30).default('P0,P1'),
  summary: z.string().min(5).max(1000),
  tags: z.array(z.string().max(40)).default([]),
  steps: z.array(z.string().min(2).max(500)).min(1),
  commands: z.array(z.string().max(800)).default([]),
});
router.get('/v1/runbooks', asyncHandler(catalogController.listRunbooks));
router.post('/v1/runbooks', requireRole('admin', 'oncall'), validateBody(runbookSchema), asyncHandler(catalogController.createRunbook));
router.patch('/v1/runbooks/:id', requireRole('admin', 'oncall'), validateBody(runbookSchema.partial()), asyncHandler(catalogController.updateRunbook));
router.delete('/v1/runbooks/:id', requireRole('admin'), asyncHandler(catalogController.deleteRunbook));

// Postmortems & Action Items
router.get('/v1/postmortems', asyncHandler(catalogController.listPostmortems));
router.patch(
  '/v1/postmortems/:id',
  requireRole('admin', 'oncall'),
  validateBody(z.object({ status: z.enum(['draft', 'in_review', 'published']) })),
  asyncHandler(catalogController.updatePostmortemStatus)
);
router.patch(
  '/v1/action-items/:id',
  requireRole('admin', 'oncall'),
  validateBody(z.object({ status: z.enum(['open', 'in_progress', 'done']) })),
  asyncHandler(catalogController.updateActionItem)
);

// Settings & Webhook Tester
router.get('/v1/settings', asyncHandler(settingsController.get));
router.post(
  '/v1/settings/ai-key',
  requireRole('admin'),
  validateBody(z.object({ apiKey: z.string().max(300).optional() })),
  asyncHandler(settingsController.updateAiKey)
);
router.post(
  '/v1/settings/ai-test',
  requireRole('admin'),
  validateBody(z.object({ apiKey: z.string().max(300).optional() })),
  asyncHandler(settingsController.testAiConnection)
);
router.patch(
  '/v1/settings/routing-policy',
  requireRole('admin'),
  validateBody(
    z.object({
      lunaEffort: z.enum(['none', 'low', 'medium', 'high']).optional(),
      terraEffort: z.enum(['none', 'low', 'medium', 'high']).optional(),
      solEffort: z.enum(['none', 'low', 'medium', 'high']).optional(),
      autoInvestigateSeverities: z.array(z.enum(['P0', 'P1', 'P2', 'P3'])).optional(),
      fallbackEnabled: z.boolean().optional(),
      budgetDowngradeEnabled: z.boolean().optional(),
      monthlyBudgetUsd: z.number().min(1).max(100000).optional(),
    })
  ),
  asyncHandler(settingsController.updateRoutingPolicy)
);
router.patch(
  '/v1/settings/users/:userId/role',
  requireRole('admin'),
  validateBody(z.object({ role: z.enum(['admin', 'oncall', 'viewer']) })),
  asyncHandler(settingsController.updateUserRole)
);
router.patch(
  '/v1/settings/users/:userId/oncall',
  requireRole('admin', 'oncall'),
  validateBody(z.object({ active: z.boolean() })),
  asyncHandler(settingsController.toggleOnCall)
);
router.post(
  '/v1/settings/webhooks/test',
  requireRole('admin', 'oncall'),
  validateBody(
    z.object({
      webhookConfigId: z.string().optional(),
      payload: webhookPayloadSchema,
    })
  ),
  asyncHandler(webhookController.testSignedWebhook)
);

export default router;
