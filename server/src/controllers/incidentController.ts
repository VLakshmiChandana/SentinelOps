import type { Request, Response } from 'express';
import { incidentRepo } from '../repositories/incidentRepo.js';
import { investigationRepo } from '../repositories/investigationRepo.js';
import { serviceRepo } from '../repositories/serviceRepo.js';
import { runbookRepo } from '../repositories/runbookRepo.js';
import { incidentService } from '../services/incidentService.js';
import { alertIngestionService } from '../services/alertIngestionService.js';
import { simulatorService } from '../services/simulatorService.js';
import { postmortemService } from '../services/postmortemService.js';
import { jobRepo } from '../repositories/jobRepo.js';
import { workerService } from '../services/workerService.js';
import { sseHub } from '../events/sseHub.js';
import { ALLOWED_TRANSITIONS } from '../types/index.js';
import { Errors } from '../utils/errors.js';

export const incidentController = {
  list(req: Request, res: Response) {
    const wsId = req.user!.workspaceId;
    const items = incidentRepo.list(wsId, {
      status: req.query.status as string | undefined,
      severity: req.query.severity as string | undefined,
      serviceId: req.query.serviceId as string | undefined,
      q: req.query.q as string | undefined,
      limit: req.query.limit ? Number(req.query.limit) : 50,
    });
    res.json({ incidents: items });
  },

  getDetail(req: Request, res: Response) {
    const wsId = req.user!.workspaceId;
    const incident = incidentRepo.findById(wsId, req.params.id);
    if (!incident) throw Errors.notFound('Incident');

    const alerts = incidentRepo.listAlerts(wsId, incident.id);
    const dedupExclusions = incidentRepo.listDedupExclusionsForIncident(wsId, incident.id);
    const timeline = incidentRepo.listTimeline(wsId, incident.id);
    const investigations = investigationRepo.listByIncident(wsId, incident.id);
    const deployments = incident.service_id
      ? serviceRepo.listDeployments(wsId, { serviceId: incident.service_id, limit: 6 })
      : serviceRepo.listDeployments(wsId, { limit: 6 });
    const suspectDeployment = incident.suspect_deployment_id
      ? serviceRepo.findDeploymentById(wsId, incident.suspect_deployment_id)
      : null;
    const postmortem = runbookRepo.findPostmortemByIncident(wsId, incident.id);
    const statusUpdates = runbookRepo.listStatusUpdates(wsId, incident.id);
    const matchedRunbookId = (investigations[0]?.matched_runbook_id as string | undefined) || null;
    const matchedRunbook = matchedRunbookId ? runbookRepo.findById(wsId, matchedRunbookId) : null;

    res.json({
      incident,
      allowedTransitions: ALLOWED_TRANSITIONS[incident.status],
      alerts,
      dedupExclusions,
      timeline,
      investigations,
      deployments,
      suspectDeployment,
      matchedRunbook,
      postmortem,
      statusUpdates,
    });
  },

  listAlertOccurrences(req: Request, res: Response) {
    const wsId = req.user!.workspaceId;
    const alert = incidentRepo.findAlertById(wsId, req.params.id);
    if (!alert) throw Errors.notFound('Alert');
    const limit = req.query.limit ? Number(req.query.limit) : 50;
    const occurrences = incidentRepo.listAlertOccurrences(wsId, req.params.id, Number.isFinite(limit) ? limit : 50);
    res.json({ alertId: req.params.id, occurrences });
  },

  splitAlert(req: Request, res: Response) {
    const out = alertIngestionService.splitAlert(req.user!, req.params.id, {
      reason: req.body.reason,
      scope: req.body.scope,
      severity: req.body.severity,
      title: req.body.title,
      createExclusion: req.body.createExclusion,
    });
    res.status(201).json(out);
  },

  revokeDedupExclusion(req: Request, res: Response) {
    const out = alertIngestionService.revokeDedupExclusion(req.user!, req.params.id);
    res.json(out);
  },

  createManual(req: Request, res: Response) {
    const user = req.user!;
    const result = alertIngestionService.ingest({
      workspaceId: user.workspaceId,
      source: 'manual',
      serviceSlug: req.body.serviceSlug,
      title: req.body.title,
      severity: req.body.severity,
      message: req.body.message,
      stackTrace: req.body.stackTrace,
      tags: req.body.tags,
      fingerprint: `manual-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    });
    workerService.kick();
    const incident = incidentRepo.findById(user.workspaceId, result.incidentId);
    res.status(201).json({ ...result, incident });
  },

  transition(req: Request, res: Response) {
    const updated = incidentService.transitionStatus(req.user!, req.params.id, req.body.status, req.body.note);
    res.json({ incident: updated, allowedTransitions: ALLOWED_TRANSITIONS[updated.status] });
  },

  update(req: Request, res: Response) {
    const updated = incidentService.updateMetadata(req.user!, req.params.id, req.body);
    res.json({ incident: updated });
  },

  addNote(req: Request, res: Response) {
    const event = incidentService.addNote(req.user!, req.params.id, req.body.message);
    res.status(201).json({ event });
  },

  rollback(req: Request, res: Response) {
    const updated = incidentService.executeRollback(req.user!, req.params.id, req.body.deploymentId);
    res.json({ incident: updated });
  },

  runInvestigation(req: Request, res: Response) {
    const user = req.user!;
    const incident = incidentRepo.findById(user.workspaceId, req.params.id);
    if (!incident) throw Errors.notFound('Incident');

    const existing = investigationRepo.listByIncident(user.workspaceId, incident.id);
    if (
      existing.some((i) => i.status === 'running' || i.status === 'queued') ||
      jobRepo.hasPendingInvestigation(user.workspaceId, incident.id)
    ) {
      throw Errors.conflict('An AI investigation is already queued or running for this incident.');
    }

    const jobId = jobRepo.enqueue(user.workspaceId, 'run_investigation', {
      incidentId: incident.id,
      triggeredBy: user.name,
    });
    workerService.kick();
    res.status(202).json({ queued: true, jobId, incidentId: incident.id });
  },

  async generatePostmortem(req: Request, res: Response) {
    const result = await postmortemService.generatePostmortem(req.user!, req.params.id);
    res.status(201).json(result);
  },

  async draftStatusUpdate(req: Request, res: Response) {
    const result = await postmortemService.draftStatusUpdate(req.user!, req.params.id);
    res.json(result);
  },

  publishStatusUpdate(req: Request, res: Response) {
    const user = req.user!;
    const incident = incidentRepo.findById(user.workspaceId, req.params.id);
    if (!incident) throw Errors.notFound('Incident');
    const created = runbookRepo.createStatusUpdate({
      workspaceId: user.workspaceId,
      incidentId: incident.id,
      title: req.body.title,
      body: req.body.body,
      statusPhase: req.body.statusPhase,
      affectedServices: req.body.affectedServices?.length
        ? req.body.affectedServices
        : incident.service_name
          ? [incident.service_name]
          : ['Platform'],
      publishedBy: user.name,
    });
    sseHub.broadcast(user.workspaceId, 'incident_updated', { incidentId: incident.id, statusUpdateId: (created as { id?: string }).id });
    res.status(201).json({ statusUpdate: created });
  },

  listScenarios(_req: Request, res: Response) {
    res.json({ scenarios: simulatorService.listScenarios() });
  },

  simulate(req: Request, res: Response) {
    const out = simulatorService.trigger(req.user!.workspaceId, req.body.scenarioId, req.user!.name);
    workerService.kick();
    res.status(201).json(out);
  },
};
