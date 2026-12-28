// SPDX-License-Identifier: AGPL-3.0-or-later WITH AdditionRef-AIOMetadata-FSL-linking
// Copyright (C) 2021-2026 cedya77 and AIOMetadata contributors, see NOTICE
const { request, Agent, ProxyAgent }: any = require('undici');

const GEMINI_BASE_URL = 'https://generativelanguage.googleapis.com/v1beta';

interface GenerateContentOptions {
  apiKey: string;
  model: string;
  prompt: string;
  systemPrompt?: string;
  useGrounding?: boolean;
  timeout?: number;
  /** none, minimal, low, medium or high. Left out, the model thinks at its own default. */
  reasoningEffort?: string;
}

interface GenerateContentResult {
  text: string | null;
  candidates: any[];
  groundingMetadata: any | null;
  promptFeedback: any | null;
  finishReason: string | null;
  safetyRatings: any | null;
  usage: { promptTokens?: number; completionTokens?: number; thinkingTokens?: number } | null;
}

const getGeminiProxyUrl = (): string | null => {
  const geminiProxy = process.env.GEMINI_HTTPS_PROXY ?? process.env.GEMINI_HTTP_PROXY;
  if (geminiProxy) {
    try {
      return new URL(geminiProxy).toString();
    } catch (error: any) {
      console.warn('Invalid Gemini proxy URL:', geminiProxy);
    }
  }
  const globalProxy = process.env.HTTPS_PROXY ?? process.env.HTTP_PROXY;
  if (globalProxy) {
    try {
      return new URL(globalProxy).toString();
    } catch (error: any) {
      console.warn('Invalid global proxy URL:', globalProxy);
    }
  }
  return null;
};

const createGeminiDispatcher = (): any => {
  const proxyUrl = getGeminiProxyUrl();
  if (proxyUrl) {
    return new ProxyAgent({ uri: proxyUrl, allowH2: false });
  }
  return new Agent({
    allowH2: false,
    keepAliveTimeout: 30000,
    keepAliveMaxTimeout: 60000,
    connections: 50,
    pipelining: 1,
  });
};

const geminiDispatcher: any = createGeminiDispatcher();

const THINKING_LEVELS = ['MINIMAL', 'LOW', 'MEDIUM', 'HIGH'] as const;

/** No Gemini model turns thinking fully off, so none asks for the lowest level. */
const FIRST_LEVEL: Record<string, number> = { none: 0, minimal: 0, low: 1, medium: 2, high: 3 };

/** Levels each model has refused, so a refusal costs one request per process. */
const refusedLevels = new Map<string, Set<string>>();
const REFUSALS_KEPT = 200;

function noteRefusal(model: string, level: string): void {
  if (!refusedLevels.has(model) && refusedLevels.size >= REFUSALS_KEPT) {
    refusedLevels.delete(refusedLevels.keys().next().value as string);
  }
  const refused = refusedLevels.get(model) ?? new Set<string>();
  refused.add(level);
  refusedLevels.set(model, refused);
}

/** The levels to try in order: the chosen one, then each above it, then none sent. */
function levelsToTry(model: string, effort: string | undefined): Array<string | null> {
  const first = effort ? FIRST_LEVEL[effort] : undefined;
  if (first === undefined) return [null];
  const refused = refusedLevels.get(model);
  return [...THINKING_LEVELS.slice(first).filter(level => !refused?.has(level)), null];
}

const refusedThinking = (statusCode: number, data: any): boolean =>
  statusCode === 400 && /thinking/i.test(String(data?.error?.message ?? ''));

async function generateContent({ apiKey, model, prompt, systemPrompt, useGrounding = false, timeout = 30000, reasoningEffort }: GenerateContentOptions): Promise<GenerateContentResult> {
  const url = `${GEMINI_BASE_URL}/models/${model}:generateContent`;
  const startTime = Date.now();

  const body: any = {
    contents: [
      {
        parts: [{ text: prompt }]
      }
    ]
  };

  if (systemPrompt) {
    body.system_instruction = { parts: [{ text: systemPrompt }] };
  }

  if (useGrounding) {
    body.tools = [{ google_search: {} }];
  }

  const headersTimeout = timeout;
  const bodyTimeout = Math.min(timeout, 30000);

  const send = async (payload: any): Promise<{ statusCode: number; data: any }> => {
    const { statusCode, body: responseBody } = await request(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': apiKey,
      },
      body: JSON.stringify(payload),
      dispatcher: geminiDispatcher,
      headersTimeout,
      bodyTimeout,
    });
    return { statusCode, data: await responseBody.json() };
  };

  try {
    let statusCode = 0;
    let data: any = null;
    for (const level of levelsToTry(model, reasoningEffort)) {
      const payload = level ? { ...body, generationConfig: { thinkingConfig: { thinkingLevel: level } } } : body;
      ({ statusCode, data } = await send(payload));
      if (!level || !refusedThinking(statusCode, data)) break;
      noteRefusal(model, level);
    }
    const responseTime = Date.now() - startTime;

    if (statusCode !== 200) {
      const requestTracker: any = require('../lib/requestTracker');
      requestTracker.trackProviderCall('gemini', responseTime, false);

      const errorMessage = data?.error?.message || `HTTP ${statusCode}`;
      const error: any = new Error(`Gemini API error: ${errorMessage}`);
      error.statusCode = statusCode;
      error.response = data;
      throw error;
    }

    const requestTracker: any = require('../lib/requestTracker');
    requestTracker.trackProviderCall('gemini', responseTime, true);

    const candidate = data?.candidates?.[0];
    // An answer can come in several parts, and thoughts are not part of it.
    const text = (candidate?.content?.parts ?? []).filter((part: any) => !part?.thought).map((part: any) => part?.text ?? '').join('') || null;
    const groundingMetadata = candidate?.groundingMetadata || null;

    return {
      text,
      candidates: data?.candidates || [],
      groundingMetadata,
      promptFeedback: data?.promptFeedback || null,
      finishReason: candidate?.finishReason || null,
      safetyRatings: candidate?.safetyRatings || null,
      usage: data?.usageMetadata
        ? {
          promptTokens: data.usageMetadata.promptTokenCount,
          completionTokens: data.usageMetadata.candidatesTokenCount,
          thinkingTokens: data.usageMetadata.thoughtsTokenCount,
        }
        : null,
    };
  } catch (error: any) {
    const responseTime = Date.now() - startTime;

    if (!error.statusCode) {
      const requestTracker: any = require('../lib/requestTracker');
      requestTracker.trackProviderCall('gemini', responseTime, false);
    }

    throw error;
  }
}

function getAgentStats(): any {
  return geminiDispatcher.stats;
}

async function closeAgent(): Promise<void> {
  await geminiDispatcher.close();
}

export { generateContent, getAgentStats, closeAgent };
module.exports = { generateContent, getAgentStats, closeAgent };
