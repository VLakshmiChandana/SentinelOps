import OpenAI from 'openai';
import type { ZodSchema } from 'zod';
import { env, getActiveOpenAiKey } from '../config/env.js';
import { investigationRepo } from '../repositories/investigationRepo.js';
import { authRepo } from '../repositories/authRepo.js';
import { MODEL_PRICING_PER_M, type AiMode, type ModelTier, type ReasoningEffort, type RoutingPolicy } from '../types/index.js';
import { logger } from '../utils/logger.js';

export interface RoutedAiResult<T> {
  data: T;
  tier: ModelTier;
  modelId: string;
  reasoningEffort: ReasoningEffort;
  mode: AiMode;
  promptTokens: number;
  completionTokens: number;
  reasoningTokens: number;
  totalTokens: number;
  costUsd: number;
  baselineSolCostUsd: number;
  latencyMs: number;
  fallbackFrom: string | null;
}

function calcCost(tier: ModelTier, promptTokens: number, completionTokens: number): number {
  const rate = MODEL_PRICING_PER_M[tier];
  return (promptTokens * rate.input + completionTokens * rate.output) / 1_000_000;
}

function resolveTierConfig(policy: RoutingPolicy, tier: ModelTier): { modelId: string; effort: ReasoningEffort } {
  if (tier === 'luna') return { modelId: policy.luna_model || env.MODEL_LUNA, effort: policy.luna_effort };
  if (tier === 'terra') return { modelId: policy.terra_model || env.MODEL_TERRA, effort: policy.terra_effort };
  return { modelId: policy.sol_model || env.MODEL_SOL, effort: policy.sol_effort };
}

function extractJsonObject(raw: string): unknown {
  const trimmed = raw.trim();
  // Strip optional markdown code fences
  const fenceMatch = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenceMatch ? fenceMatch[1].trim() : trimmed;
  try {
    return JSON.parse(candidate);
  } catch {
    const start = candidate.indexOf('{');
    const end = candidate.lastIndexOf('}');
    if (start >= 0 && end > start) {
      return JSON.parse(candidate.slice(start, end + 1));
    }
    throw new Error('Model response did not contain valid JSON');
  }
}

function getClient(apiKey: string): OpenAI {
  return new OpenAI({
    apiKey,
    ...(env.OPENAI_BASE_URL ? { baseURL: env.OPENAI_BASE_URL } : {}),
    timeout: 60_000,
    maxRetries: 1,
  });
}

function extractResponseText(response: unknown): string {
  const r = response as {
    output_text?: string;
    output?: Array<{ type?: string; content?: Array<{ type?: string; text?: string }> }>;
  };
  if (typeof r.output_text === 'string' && r.output_text.trim().length > 0) {
    return r.output_text;
  }
  const chunks: string[] = [];
  for (const item of r.output ?? []) {
    for (const part of item.content ?? []) {
      if (typeof part.text === 'string') chunks.push(part.text);
    }
  }
  return chunks.join('\n');
}

async function sleep(ms: number): Promise<void> {
  await new Promise((r) => setTimeout(r, ms));
}

export const aiRouterService = {
  getMode(workspaceId?: string): AiMode {
    return getActiveOpenAiKey(workspaceId).key ? 'live' : 'demo';
  },

  async testConnection(overrideKey?: string, workspaceId?: string): Promise<{
    ok: boolean;
    modelId: string;
    latencyMs: number;
    message: string;
    tokens?: number;
  }> {
    const key = overrideKey?.trim() || getActiveOpenAiKey(workspaceId).key;
    const modelId = env.MODEL_LUNA;
    if (!key) {
      return { ok: false, modelId, latencyMs: 0, message: 'No OpenAI API key configured. Running in Demo mode.' };
    }
    const start = Date.now();
    try {
      const client = getClient(key);
      // Use Responses API (recommended for GPT-5.6 family)
      const resp = await (client as unknown as {
        responses: { create: (args: Record<string, unknown>) => Promise<Record<string, unknown>> };
      }).responses.create({
        model: modelId,
        instructions: 'Reply strictly with the word OK.',
        input: 'Health check',
        reasoning: { effort: 'none' },
        max_output_tokens: 16,
      });
      const usage = (resp.usage ?? {}) as { total_tokens?: number };
      return {
        ok: true,
        modelId,
        latencyMs: Date.now() - start,
        tokens: usage.total_tokens ?? 0,
        message: `Connected cleanly to ${modelId} via OpenAI Responses API.`,
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Connection failed';
      logger.warn('OpenAI connection test failed', { modelId, message: msg });
      // If the specific model returned 404/403 (e.g. preview access), check whether the API key itself is valid
      if (/model|404|403|does not exist|access/i.test(msg)) {
        try {
          const client = getClient(key);
          const list = await client.models.list();
          const gptModels = list.data
            .map((m) => m.id)
            .filter((id) => /^gpt-/i.test(id))
            .slice(0, 6);
          if (gptModels.length > 0) {
            return {
              ok: false,
              modelId,
              latencyMs: Date.now() - start,
              message: `API key is valid, but your OpenAI org cannot access "${modelId}" (${msg}). Accessible GPT models include: ${gptModels.join(', ')}.`,
            };
          }
        } catch {
          // fall through to original message
        }
      }
      return {
        ok: false,
        modelId,
        latencyMs: Date.now() - start,
        message: msg,
      };
    }
  },

  async runStructured<T>(params: {
    workspaceId: string;
    incidentId?: string | null;
    investigationId?: string | null;
    stage: string;
    preferredTier: ModelTier;
    instructions: string;
    input: string;
    maxOutputTokens?: number;
    schema: ZodSchema<T>;
    demoGenerator: () => {
      data: T;
      promptTokens: number;
      completionTokens: number;
      reasoningTokens: number;
      simulatedDelayMs: number;
    };
  }): Promise<RoutedAiResult<T>> {
    const policy = investigationRepo.getRoutingPolicy(params.workspaceId);
    let targetTier: ModelTier = params.preferredTier;
    let fallbackFrom: string | null = null;

    // Budget guardrail: downgrade Sol -> Terra when monthly budget is reached
    if (policy.budget_downgrade_enabled && targetTier === 'sol') {
      const ws = authRepo.getWorkspace(params.workspaceId);
      const spent = investigationRepo.getMonthlySpendUsd(params.workspaceId);
      if (ws && ws.monthly_ai_budget_usd > 0 && spent >= ws.monthly_ai_budget_usd) {
        fallbackFrom = 'sol (budget-guardrail)';
        targetTier = 'terra';
      }
    }

    const { key } = getActiveOpenAiKey(params.workspaceId);
    const { modelId, effort } = resolveTierConfig(policy, targetTier);

    // Deterministic Demo Mode when no live API key is supplied
    if (!key) {
      const demo = params.demoGenerator();
      await sleep(demo.simulatedDelayMs);
      const costUsd = calcCost(targetTier, demo.promptTokens, demo.completionTokens);
      const baselineSolCostUsd = calcCost('sol', demo.promptTokens, demo.completionTokens);

      investigationRepo.logUsage({
        workspaceId: params.workspaceId,
        incidentId: params.incidentId,
        investigationId: params.investigationId,
        stage: params.stage,
        tier: targetTier,
        modelId,
        reasoningEffort: effort,
        mode: 'demo',
        promptTokens: demo.promptTokens,
        completionTokens: demo.completionTokens,
        reasoningTokens: demo.reasoningTokens,
        costUsd,
        baselineSolCostUsd,
        latencyMs: demo.simulatedDelayMs,
        status: fallbackFrom ? 'fallback' : 'success',
        fallbackFrom,
      });

      return {
        data: demo.data,
        tier: targetTier,
        modelId,
        reasoningEffort: effort,
        mode: 'demo',
        promptTokens: demo.promptTokens,
        completionTokens: demo.completionTokens,
        reasoningTokens: demo.reasoningTokens,
        totalTokens: demo.promptTokens + demo.completionTokens,
        costUsd,
        baselineSolCostUsd,
        latencyMs: demo.simulatedDelayMs,
        fallbackFrom,
      };
    }

    // Live OpenAI Responses API execution with automatic tier fallback chain
    const chain: ModelTier[] = [targetTier];
    if (policy.fallback_enabled) {
      if (targetTier === 'sol') chain.push('terra', 'luna');
      else if (targetTier === 'terra') chain.push('luna');
    }

    const client = getClient(key);
    let lastError: string = 'Unknown AI error';

    for (let idx = 0; idx < chain.length; idx++) {
      const currentTier = chain[idx];
      const cfg = resolveTierConfig(policy, currentTier);
      const start = Date.now();
      const attemptFallbackFrom = idx === 0 ? fallbackFrom : resolveTierConfig(policy, chain[idx - 1]).modelId;

      try {
        const payload: Record<string, unknown> = {
          model: cfg.modelId,
          instructions: `${params.instructions}\n\nIMPORTANT: Return strictly valid JSON matching the requested schema. No markdown fences or commentary.`,
          input: params.input,
          max_output_tokens: params.maxOutputTokens ?? 1800,
          text: { format: { type: 'json_object' } },
        };
        if (cfg.effort !== 'none') {
          payload.reasoning = { effort: cfg.effort };
        } else {
          payload.reasoning = { effort: 'none' };
          payload.temperature = 0.2;
        }

        const resp = await (client as unknown as {
          responses: { create: (args: Record<string, unknown>) => Promise<Record<string, unknown>> };
        }).responses.create(payload);

        const text = extractResponseText(resp);
        const parsedJson = extractJsonObject(text);
        const validated = params.schema.parse(parsedJson);

        const usage = (resp.usage ?? {}) as {
          input_tokens?: number;
          output_tokens?: number;
          output_tokens_details?: { reasoning_tokens?: number };
        };
        const promptTokens = usage.input_tokens ?? Math.ceil((params.instructions.length + params.input.length) / 4);
        const completionTokens = usage.output_tokens ?? Math.ceil(text.length / 4);
        const reasoningTokens = usage.output_tokens_details?.reasoning_tokens ?? 0;
        const latencyMs = Date.now() - start;
        const costUsd = calcCost(currentTier, promptTokens, completionTokens);
        const baselineSolCostUsd = calcCost('sol', promptTokens, completionTokens);

        investigationRepo.logUsage({
          workspaceId: params.workspaceId,
          incidentId: params.incidentId,
          investigationId: params.investigationId,
          stage: params.stage,
          tier: currentTier,
          modelId: cfg.modelId,
          reasoningEffort: cfg.effort,
          mode: 'live',
          promptTokens,
          completionTokens,
          reasoningTokens,
          costUsd,
          baselineSolCostUsd,
          latencyMs,
          status: attemptFallbackFrom ? 'fallback' : 'success',
          fallbackFrom: attemptFallbackFrom,
        });

        return {
          data: validated,
          tier: currentTier,
          modelId: cfg.modelId,
          reasoningEffort: cfg.effort,
          mode: 'live',
          promptTokens,
          completionTokens,
          reasoningTokens,
          totalTokens: promptTokens + completionTokens,
          costUsd,
          baselineSolCostUsd,
          latencyMs,
          fallbackFrom: attemptFallbackFrom,
        };
      } catch (err) {
        lastError = err instanceof Error ? err.message : String(err);
        logger.warn('AI tier invocation failed', {
          stage: params.stage,
          modelId: cfg.modelId,
          attempt: idx + 1,
          error: lastError,
        });
        investigationRepo.logUsage({
          workspaceId: params.workspaceId,
          incidentId: params.incidentId,
          investigationId: params.investigationId,
          stage: params.stage,
          tier: currentTier,
          modelId: cfg.modelId,
          reasoningEffort: cfg.effort,
          mode: 'live',
          promptTokens: 0,
          completionTokens: 0,
          reasoningTokens: 0,
          costUsd: 0,
          baselineSolCostUsd: 0,
          latencyMs: Date.now() - start,
          status: 'error',
          fallbackFrom: attemptFallbackFrom,
          errorMessage: lastError.slice(0, 300),
        });
      }
    }

    // If all live models failed (e.g., invalid key / rate limit / model access), cleanly fall back to demo engine with explicit tag
    logger.warn('All live AI tiers exhausted; falling back to deterministic demo synthesis', {
      stage: params.stage,
      lastError,
    });
    const demo = params.demoGenerator();
    const costUsd = 0;
    const baselineSolCostUsd = 0;
    return {
      data: demo.data,
      tier: targetTier,
      modelId: `${modelId} (demo-fallback)`,
      reasoningEffort: effort,
      mode: 'demo',
      promptTokens: demo.promptTokens,
      completionTokens: demo.completionTokens,
      reasoningTokens: demo.reasoningTokens,
      totalTokens: demo.promptTokens + demo.completionTokens,
      costUsd,
      baselineSolCostUsd,
      latencyMs: demo.simulatedDelayMs,
      fallbackFrom: `live-error: ${lastError.slice(0, 100)}`,
    };
  },
};
