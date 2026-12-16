import type { Request, Response } from 'express';
import { alertIngestionService } from '../services/alertIngestionService.js';
import { workerService } from '../services/workerService.js';
import { verifyHmacSignature, computeHmacSha256 } from '../utils/crypto.js';
import { getDb } from '../db/connection.js';
import { Errors } from '../utils/errors.js';

export const webhookController = {
  /**
   * Public external webhook endpoint verified via HMAC-SHA256 (`X-Sentinel-Signature: sha256=<hex>`)
   * Supports idempotent retries via `X-Idempotency-Key` or body `idempotencyKey`.
   */
  ingestExternal(req: Request, res: Response) {
    const workspaceSlug = req.params.workspaceSlug;
    const ws = getDb().prepare('SELECT id FROM workspaces WHERE slug = ?').get(workspaceSlug) as
      | { id: string }
      | undefined;
    if (!ws) throw Errors.notFound('Workspace');

    const configs = getDb()
      .prepare('SELECT * FROM webhook_configs WHERE workspace_id = ? AND is_active = 1')
      .all(ws.id) as Array<{ id: string; signing_secret: string; source_type: string }>;

    const signature = req.header('x-sentinel-signature') || '';
    const rawBody = req.rawBody ?? JSON.stringify(req.body);
    const matched = configs.find((c) => verifyHmacSignature(c.signing_secret, rawBody, signature));

    if (!matched) {
      throw Errors.unauthorized('Invalid or missing X-Sentinel-Signature HMAC-SHA256 header.');
    }

    alertIngestionService.touchWebhookConfig(matched.id);

    const idempotencyKey = (req.header('x-idempotency-key') || req.body.idempotencyKey || undefined) as
      | string
      | undefined;

    const result = alertIngestionService.ingest({
      workspaceId: ws.id,
      source: req.body.source || matched.source_type || 'webhook',
      serviceSlug: req.body.service,
      title: req.body.title,
      severity: req.body.severity,
      message: req.body.message,
      stackTrace: req.body.stackTrace,
      fingerprint: req.body.fingerprint,
      idempotencyKey,
      labels: req.body.labels,
      tags: req.body.tags,
      rawPayload: req.body,
    });

    if (result.status === 'incident_created') {
      workerService.kick();
    }

    res.status(result.status === 'idempotent_replay' ? 200 : 202).json(result);
  },

  /**
   * Authenticated in-app webhook simulator/tester for Settings page (computes real HMAC signature and runs ingestion)
   */
  testSignedWebhook(req: Request, res: Response) {
    const wsId = req.user!.workspaceId;
    const cfg = alertIngestionService.findWebhookConfig(wsId, req.body.webhookConfigId);
    if (!cfg) throw Errors.notFound('Active webhook config');

    const payload = req.body.payload;
    const raw = JSON.stringify(payload);
    const sig = `sha256=${computeHmacSha256(String(cfg.signing_secret), raw)}`;

    alertIngestionService.touchWebhookConfig(String(cfg.id));
    const result = alertIngestionService.ingest({
      workspaceId: wsId,
      source: payload.source || String(cfg.source_type),
      serviceSlug: payload.service,
      title: payload.title,
      severity: payload.severity,
      message: payload.message,
      stackTrace: payload.stackTrace,
      fingerprint: payload.fingerprint,
      idempotencyKey: payload.idempotencyKey,
      rawPayload: payload,
    });

    if (result.status === 'incident_created') {
      workerService.kick();
    }

    res.json({ verified: true, signature: sig, result });
  },
};
