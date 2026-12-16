import { z } from 'zod';
import { withTransaction } from '../db/connection.js';
import { incidentRepo } from '../repositories/incidentRepo.js';
import { runbookRepo } from '../repositories/runbookRepo.js';
import { aiRouterService } from './aiRouterService.js';
import type { AuthUser } from '../types/index.js';
import { Errors } from '../utils/errors.js';

const postmortemSchema = z.object({
  title: z.string(),
  executiveSummary: z.string(),
  rootCause: z.string(),
  impactDetails: z.string(),
  detectionNotes: z.string(),
  whatWentWell: z.array(z.string()).min(1).max(6),
  whatWentWrong: z.array(z.string()).min(1).max(6),
  lessonsLearned: z.array(z.string()).min(1).max(6),
  actionItems: z
    .array(
      z.object({
        title: z.string(),
        owner: z.string(),
        priority: z.enum(['critical', 'high', 'medium', 'low']),
      })
    )
    .min(2)
    .max(6),
});

const statusDraftSchema = z.object({
  title: z.string(),
  body: z.string(),
  statusPhase: z.enum(['investigating', 'identified', 'monitoring', 'resolved']),
});

export const postmortemService = {
  async generatePostmortem(user: AuthUser, incidentId: string) {
    const incident = incidentRepo.findById(user.workspaceId, incidentId);
    if (!incident) throw Errors.notFound('Incident');

    const timeline = incidentRepo.listTimeline(user.workspaceId, incident.id);
    const alerts = incidentRepo.listAlerts(user.workspaceId, incident.id);

    const timelineMd = timeline
      .map((e) => {
        const ts = new Date(String(e.created_at)).toISOString().replace('T', ' ').slice(0, 19) + 'Z';
        return `- **${ts}** *(${String(e.actor_name)})*: ${String(e.message)}`;
      })
      .join('\n');

    const durationMin = incident.resolved_at
      ? Math.max(1, Math.round((new Date(incident.resolved_at).getTime() - new Date(incident.created_at).getTime()) / 60_000))
      : Math.max(1, Math.round((Date.now() - new Date(incident.created_at).getTime()) / 60_000));

    const res = await aiRouterService.runStructured({
      workspaceId: user.workspaceId,
      incidentId: incident.id,
      stage: 'postmortem',
      preferredTier: 'terra',
      instructions: `You are GPT-5.6 Terra drafting a concise, blameless SRE postmortem document. Focus on systems, guardrails, and concrete engineering action items—never blame individuals.
JSON schema: { "title": string, "executiveSummary": string, "rootCause": string, "impactDetails": string, "detectionNotes": string, "whatWentWell": string[], "whatWentWrong": string[], "lessonsLearned": string[], "actionItems": [{ "title": string, "owner": string, "priority": "critical"|"high"|"medium"|"low" }] }`,
      input: `Incident ${incident.incident_key} (${incident.severity}, ${incident.status})\nTitle: ${incident.title}\nService: ${incident.service_name || 'Unknown'}\nDuration: ~${durationMin} minutes\nAlerts: ${incident.alert_count} (${incident.dedup_saved_count} deduplicated)\nRoot Cause: ${incident.root_cause || 'Under investigation'}\n\nTimeline:\n${timelineMd}`,
      maxOutputTokens: 1600,
      schema: postmortemSchema,
      demoGenerator: () => ({
        data: {
          title: `Postmortem: ${incident.incident_key} — ${incident.title}`,
          executiveSummary: `On ${incident.created_at.slice(0, 10)}, ${incident.service_name || 'the affected service'} experienced a ${incident.severity} incident lasting approximately ${durationMin} minutes. ${incident.alert_count} monitoring signals were consolidated into ${incident.incident_key} (${incident.dedup_saved_count} duplicates suppressed). The team mitigated impact through targeted rollback/configuration isolation.`,
          rootCause:
            incident.root_cause ||
            `A defect or resource exhaustion pattern in ${incident.service_name || 'the target service'} triggered sustained failures matching "${incident.title}". Follow-up verification is tracked in the action items below.`,
          impactDetails: `Service ${incident.service_name || 'affected'} experienced ${incident.severity === 'P0' ? 'critical error rates and customer-facing 5xx responses' : 'elevated tail latency and degraded throughput'} for ~${durationMin} minutes. Zero data loss was recorded.`,
          detectionNotes: `Detected automatically via ${String(alerts[0]?.source || 'monitoring')} webhook. SentinelOps grouped ${incident.alert_count} incoming alerts into 1 incident and ran automated 3-tier GPT-5.6 root-cause correlation.`,
          whatWentWell: [
            `Automated deduplication suppressed ${incident.dedup_saved_count} redundant alert(s), reducing pager fatigue.`,
            'Structured timeline & 3-tier AI correlation accelerated root-cause identification.',
            'Clear ownership and rollback commands kept mitigation disciplined and safe.',
          ],
          whatWentWrong: [
            'Staging environment lacked production-scale traffic/data characteristics to catch the defect pre-merge.',
            'Automated canary error-budget gate did not abort the rollout automatically before blast radius expanded.',
          ],
          lessonsLearned: [
            'Enforce regression tests and static lint rules targeting the exact failure class in CI.',
            'Pair canary rollouts with automated rollback on >2% 5xx or latency SLO burn.',
          ],
          actionItems: [
            {
              title: `Add automated regression test covering ${incident.service_slug || 'service'} failure path`,
              owner: incident.assignee_name || user.name,
              priority: 'critical',
            },
            {
              title: `Configure automated canary rollback gate for ${incident.service_name || 'service'}`,
              owner: incident.assignee_name || user.name,
              priority: 'high',
            },
            {
              title: `Update runbook and synthetic alert thresholds from ${incident.incident_key} findings`,
              owner: user.name,
              priority: 'medium',
            },
          ],
        },
        promptTokens: 3200,
        completionTokens: 1420,
        reasoningTokens: 410,
        simulatedDelayMs: 900,
      }),
    });

    const pm = runbookRepo.upsertPostmortem({
      workspaceId: user.workspaceId,
      incidentId: incident.id,
      title: res.data.title,
      executiveSummary: res.data.executiveSummary,
      rootCause: res.data.rootCause,
      impactDetails: res.data.impactDetails,
      detectionNotes: res.data.detectionNotes,
      timelineMarkdown: timelineMd,
      whatWentWell: res.data.whatWentWell,
      whatWentWrong: res.data.whatWentWrong,
      lessonsLearned: res.data.lessonsLearned,
      authorName: `${user.name} (drafted with GPT-5.6 ${res.tier.toUpperCase()})`,
      actionItems: res.data.actionItems,
    });

    withTransaction((db) => {
      incidentRepo.appendTimeline(db, {
        workspaceId: user.workspaceId,
        incidentId: incident.id,
        actorType: 'ai',
        actorName: `GPT-5.6 ${res.tier.toUpperCase()}`,
        eventType: 'postmortem_generated',
        message: `Generated blameless postmortem draft with ${res.data.actionItems.length} follow-up action items.`,
      });
    });

    return { postmortem: pm, aiMeta: { tier: res.tier, modelId: res.modelId, mode: res.mode, costUsd: res.costUsd } };
  },

  async draftStatusUpdate(user: AuthUser, incidentId: string) {
    const incident = incidentRepo.findById(user.workspaceId, incidentId);
    if (!incident) throw Errors.notFound('Incident');

    const defaultPhase =
      incident.status === 'resolved'
        ? 'resolved'
        : incident.status === 'mitigated'
          ? 'monitoring'
          : incident.root_cause
            ? 'identified'
            : 'investigating';

    const res = await aiRouterService.runStructured({
      workspaceId: user.workspaceId,
      incidentId: incident.id,
      stage: 'status_update',
      preferredTier: 'terra',
      instructions: `You are GPT-5.6 Terra writing a calm, transparent, customer-facing status page update. Never leak internal hostnames, SQL queries, stack traces, or employee names. Keep body to 2-3 clear sentences.
JSON schema: { "title": string, "body": string, "statusPhase": "investigating"|"identified"|"monitoring"|"resolved" }`,
      input: `Incident ${incident.incident_key} (${incident.severity}, ${incident.status})\nService: ${incident.service_name || 'Platform'}\nTitle: ${incident.title}\nSummary: ${incident.summary}\nRoot Cause: ${incident.root_cause || 'Under active investigation'}`,
      maxOutputTokens: 450,
      schema: statusDraftSchema,
      demoGenerator: () => {
        const svc = incident.service_name || 'core platform services';
        const templates = {
          investigating: {
            title: `Investigating elevated errors on ${svc}`,
            body: `We are currently investigating intermittent errors and increased latency affecting ${svc}. Other platform features continue to operate normally. We will share our next update within 15 minutes.`,
          },
          identified: {
            title: `Root cause identified for ${svc} disruption`,
            body: `Our engineering team has identified the underlying cause affecting ${svc} and is actively applying a fix to restore normal service. We will continue monitoring closely and confirm once fully resolved.`,
          },
          monitoring: {
            title: `Fix deployed — monitoring ${svc} recovery`,
            body: `A remediation has been deployed for ${svc} and error rates are returning toward normal levels. We are actively monitoring system stability before marking this incident resolved.`,
          },
          resolved: {
            title: `Resolved: ${svc} service disruption`,
            body: `The earlier issue affecting ${svc} has been fully resolved and all systems are operating normally. We apologize for any inconvenience and are publishing an internal postmortem to prevent recurrence.`,
          },
        };
        return {
          data: { ...templates[defaultPhase], statusPhase: defaultPhase },
          promptTokens: 1340,
          completionTokens: 210,
          reasoningTokens: 90,
          simulatedDelayMs: 550,
        };
      },
    });

    return { draft: res.data, aiMeta: { tier: res.tier, modelId: res.modelId, mode: res.mode, costUsd: res.costUsd } };
  },
};
