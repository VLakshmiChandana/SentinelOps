import type { Request, Response } from 'express';
import { serviceRepo } from '../repositories/serviceRepo.js';
import { runbookRepo } from '../repositories/runbookRepo.js';
import { incidentRepo } from '../repositories/incidentRepo.js';
import { getDb } from '../db/connection.js';
import { DEMO_WORKSPACE_ID } from '../db/seed.js';
import { sseHub } from '../events/sseHub.js';
import { Errors } from '../utils/errors.js';

export const catalogController = {
  // Services & Topology
  topology(req: Request, res: Response) {
    const wsId = req.user!.workspaceId;
    const services = serviceRepo.list(wsId);
    const dependencies = serviceRepo.listDependencies(wsId);
    const deployments = serviceRepo.listDeployments(wsId, { limit: 15 });
    res.json({ services, dependencies, deployments });
  },

  serviceDeployments(req: Request, res: Response) {
    const wsId = req.user!.workspaceId;
    const deployments = serviceRepo.listDeployments(wsId, { serviceId: req.params.id, limit: 10 });
    res.json({ deployments });
  },

  updateServiceHealth(req: Request, res: Response) {
    const wsId = req.user!.workspaceId;
    const svc = serviceRepo.findById(wsId, req.params.id);
    if (!svc) throw Errors.notFound('Service');
    serviceRepo.updateHealth(wsId, svc.id, req.body.healthStatus);
    const updated = serviceRepo.findById(wsId, svc.id);
    sseHub.broadcast(wsId, 'incident_updated', { serviceId: svc.id, healthStatus: req.body.healthStatus });
    res.json({ service: updated });
  },

  // Runbooks CRUD
  listRunbooks(req: Request, res: Response) {
    const items = runbookRepo.list(req.user!.workspaceId, req.query.q as string | undefined);
    res.json({ runbooks: items });
  },

  createRunbook(req: Request, res: Response) {
    const created = runbookRepo.create({
      workspaceId: req.user!.workspaceId,
      ...req.body,
      updatedBy: req.user!.name,
    });
    res.status(201).json({ runbook: created });
  },

  updateRunbook(req: Request, res: Response) {
    const updated = runbookRepo.update(req.user!.workspaceId, req.params.id, {
      ...req.body,
      updatedBy: req.user!.name,
    });
    if (!updated) throw Errors.notFound('Runbook');
    res.json({ runbook: updated });
  },

  deleteRunbook(req: Request, res: Response) {
    const ok = runbookRepo.remove(req.user!.workspaceId, req.params.id);
    if (!ok) throw Errors.notFound('Runbook');
    res.json({ ok: true });
  },

  // Postmortems & Action Items
  listPostmortems(req: Request, res: Response) {
    const wsId = req.user!.workspaceId;
    const postmortems = runbookRepo.listPostmortems(wsId);
    const actionItems = runbookRepo.listAllActionItems(wsId);
    res.json({ postmortems, actionItems });
  },

  updatePostmortemStatus(req: Request, res: Response) {
    const ok = runbookRepo.updatePostmortemStatus(req.user!.workspaceId, req.params.id, req.body.status);
    if (!ok) throw Errors.notFound('Postmortem');
    res.json({ ok: true });
  },

  updateActionItem(req: Request, res: Response) {
    const ok = runbookRepo.updateActionItem(req.user!.workspaceId, req.params.id, req.body.status);
    if (!ok) throw Errors.notFound('Action item');
    res.json({ ok: true });
  },

  // Public Status Page (works both signed-in and public via slug)
  publicStatus(req: Request, res: Response) {
    const requestedSlug = typeof req.params.slug === 'string' ? req.params.slug.trim() : '';
    const slug = requestedSlug || req.user?.workspaceSlug || 'acme-cloud';
    const ws = getDb().prepare('SELECT id, name, slug FROM workspaces WHERE slug = ?').get(slug) as
      | { id: string; name: string; slug: string }
      | undefined;
    if (requestedSlug && !ws) {
      throw Errors.notFound('Status page');
    }
    const wsId = ws?.id ?? DEMO_WORKSPACE_ID;
    const wsName = ws?.name ?? 'Aurelia Cloud Ops';
    const resolvedSlug = ws?.slug ?? 'acme-cloud';

    const services = serviceRepo.list(wsId).map((s) => ({
      id: s.id,
      slug: s.slug,
      name: s.name,
      tier: s.tier,
      health_status: s.health_status,
      uptime_30d: s.uptime_30d,
    }));
    const updates = runbookRepo.listStatusUpdates(wsId);
    const activeIncidents = incidentRepo
      .list(wsId, { status: 'active', limit: 10 })
      .map((i) => ({
        incident_key: i.incident_key,
        title: i.title,
        severity: i.severity,
        status: i.status,
        service_name: i.service_name,
        created_at: i.created_at,
      }));

    const hasOutage = services.some((s) => s.health_status === 'outage');
    const hasDegraded = services.some((s) => s.health_status === 'degraded');
    const overallStatus = hasOutage ? 'major_outage' : hasDegraded ? 'partial_degradation' : 'operational';

    res.json({ workspaceName: wsName, slug: resolvedSlug, overallStatus, services, activeIncidents, updates });
  },
};
