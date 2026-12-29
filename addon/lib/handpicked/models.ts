// SPDX-License-Identifier: FSL-1.1-ALv2
// Copyright (C) 2026 cedya77 and AIOMetadata contributors, see NOTICE
import consola from 'consola';
import { envInt } from '../../utils/envNumber';
import type { PickRequest, Thinking } from './types';

const logger = consola.withTag('Handpicked');

export interface AiKeys {
  gemini?: string;
  openrouter?: string;
}

interface Candidate {
  provider: 'gemini' | 'openrouter';
  apiKey: string;
  model: string;
}

interface AskOptions {
  system?: string;
  maxTokens?: number;
  /** Lets the provider search the web for this answer. */
  search?: boolean;
}

export interface Asker {
  ask(prompt: string, options?: AskOptions): Promise<string>;
  /** The model that answers now, and what the answers cost so far where the provider says. */
  state(): { provider: string; model: string; calls: number; cost: number };
}

export function keysFor(config: any, given: AiKeys = {}): AiKeys {
  const { instanceGeminiKey }: any = require('../../utils/recommendations/provider');
  return {
    gemini: config?.apiKeys?.gemini || given.gemini || instanceGeminiKey() || undefined,
    openrouter: config?.apiKeys?.openrouter || given.openrouter || process.env.OPENROUTER_API_KEY || undefined,
  };
}

/** The model that was chosen, then a lighter one from the same provider, then the other provider. */
export function modelChain(config: any, spec: Pick<PickRequest, 'provider' | 'model'>, keys: AiKeys): Candidate[] {
  const { resolveCatalogModel, defaultModelFor }: any = require('../../utils/ai-model-resolver');
  const { isCustomAiEndpoint }: any = require('../../utils/ai-endpoint');
  const { getSetting }: any = require('../settingsService');
  const other = spec.provider === 'gemini' ? 'openrouter' : 'gemini';
  const lighter = spec.provider === 'gemini'
    ? defaultModelFor('gemini')
    : isCustomAiEndpoint() ? '' : String(getSetting('HANDPICKED_BACKUP_MODEL') || '').trim();
  const wanted: Array<[Candidate['provider'], string]> = [
    [spec.provider, resolveCatalogModel({ config, provider: spec.provider, requestedModel: spec.model })],
    [spec.provider, lighter],
    [other, resolveCatalogModel({ config, provider: other })],
  ];
  const seen = new Set<string>();
  return wanted.flatMap(([provider, model]) => {
    const apiKey = keys[provider];
    const id = `${provider}/${model}`;
    if (!apiKey || !model || seen.has(id)) return [];
    seen.add(id);
    return [{ provider, apiKey, model }];
  });
}

/** Asks one model until it fails, then the next one for the rest of the list, so a busy model costs one wait. */
export function createAsker(candidates: Candidate[], thinking: Thinking, cancelled: () => boolean): Asker {
  const { budgetFor }: any = require('../../utils/recommendations/provider');
  const { isPresetModel, withWebSearch }: any = require('../../utils/ai-model-resolver');
  let current = 0;
  let calls = 0;
  let cost = 0;

  const ask = async (prompt: string, options: AskOptions = {}): Promise<string> => {
    let failure: any = null;
    for (let at = current; at < candidates.length; at = Math.max(at + 1, current)) {
      if (cancelled()) throw new Error('Cancelled');
      const one = candidates[at];
      const { generateContent }: any = require(one.provider === 'openrouter' ? '../../utils/openrouter-client' : '../../utils/gemini-client');
      calls += 1;
      try {
        const reply = await generateContent({
          apiKey: one.apiKey,
          model: options.search && one.provider === 'openrouter' ? withWebSearch(one.model, true) : one.model,
          useGrounding: options.search === true && one.provider === 'gemini',
          prompt,
          systemPrompt: options.system,
          timeout: envInt('HANDPICKED_TIMEOUT', 90, 5) * 1000,
          maxTokens: budgetFor(options.maxTokens ?? 1024, thinking, 4096),
          reasoningEffort: isPresetModel(one.model) ? '' : thinking,
        });
        cost += Number(reply?.usage?.cost) || 0;
        if (reply?.text) return reply.text;
        failure = new Error(`${one.model} answered with nothing${reply?.finishReason ? ` (${reply.finishReason})` : ''}`);
      } catch (error: any) {
        failure = error;
      }
      logger.warn(`${one.provider}/${one.model} did not answer: ${failure?.message || failure}`);
      current = Math.max(current, Math.min(at + 1, candidates.length - 1));
    }
    throw failure ?? new Error('No AI model could be asked');
  };

  return {
    ask,
    state: () => ({ provider: candidates[current]?.provider ?? '', model: candidates[current]?.model ?? '', calls, cost }),
  };
}
