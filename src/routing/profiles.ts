import type { Provider } from '../constants';

/** Profile id = `<provider>/<harness folder>`; `model` is what the provider is sent. */
export const PROFILES: Record<string, { provider: Provider; model: string }> = {
  'near/qwen3.8-27b': { provider: 'near', model: 'Qwen/Qwen3.8-27B' },
  'near/qwen3.6-35b-a3b': { provider: 'near', model: 'Qwen/Qwen3.6-35B-A3B-FP8' },
  // In no lane (RedPill retires it 2026-12-28). Kept so a pin or a failed probe answers 503 to an app
  // that still asks for it, which moves on to its next model; the app stops on any status under 500.
  'redpill/qwen3.8-27b': { provider: 'redpill', model: 'qwen/qwen3.8-27b' },
  'redpill/gemma-4-31b': { provider: 'redpill', model: 'google/gemma-4-31b-it' },
  'redpill/qwen4-35b-a3b': { provider: 'redpill', model: 'qwen/qwen4-35b-a3b' },
};

/** Chat lanes: ordered by SPEED alone, fastest first, among profiles that pass the evals.
 *  Measured end to end with E2EE through staging on the follow corpus (2026-11-27, p50 per
 *  turn): Qwen3.6 2.6s, Gemma 5.0s, NEAR Qwen3.8 16-19s. */
export const CHAT_MODELS = ['near/qwen3.6-35b-a3b', 'redpill/gemma-4-31b', 'near/qwen3.8-27b'];
/** Scoring, topics and background: ordered by speed AND cost, among profiles that pass the
 *  evals. RedPill serves no batch or async job, so its profiles come last. */
export const SCORING_MODELS = ['near/qwen3.6-35b-a3b', 'near/qwen3.8-27b', 'redpill/gemma-4-31b'];

/** Page translation leads with these, then scoring's chain. Qualified for translate alone, so
 *  they appear in no other lane. Sync chat only: RedPill serves no job. */
export const TRANSLATE_MODELS = ['redpill/qwen4-35b-a3b'];

/** Default ranking per lane. Mirrors the app's built-in fallback table. No fact-check lane: the quick
 *  fact check rides chat-single; a build that still asks for it falls back to its own table. */
export const LANES: Record<string, string[]> = {
  'chat-tools': CHAT_MODELS,
  'chat-single': CHAT_MODELS,
  scoring: SCORING_MODELS,
  topics: SCORING_MODELS,
  background: SCORING_MODELS,
  translate: [...TRANSLATE_MODELS, ...SCORING_MODELS],
};

/** Ids that released app builds still ask for and that have no profile. Any other id is refused. */
export const RELEASED_MODELS: Record<Provider, string[]> = {
  near: [
    'Qwen/Qwen3-30B-A3B-Instruct-2507',
    'Qwen/Qwen3.5-122B-A10B',
    'deepseek-ai/DeepSeek-V4-Flash',
    'deepseek-ai/DeepSeek-V4.1-Flash-1017',
    'google/gemma-4-31B-it',
    'openai/gpt-oss-120b',
    'z-ai/glm-5.3-flash',
    'zai-org/GLM-5.1-FP8',
  ],
  redpill: ['moonshotai/kimi-k2.6'],
};

export function profileFor(provider: Provider, model: string): string | undefined {
  return Object.keys(PROFILES).find(
    (id) => PROFILES[id].provider === provider && PROFILES[id].model === model,
  );
}
