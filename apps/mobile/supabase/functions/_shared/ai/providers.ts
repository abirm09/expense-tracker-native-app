// Provider-agnostic AI calls, ported from Career Bridge's AiTextService and
// connection tester. Keys are only ever sent in a header and never logged.

export const AI_PROVIDERS = ['ANTHROPIC', 'OPENAI', 'GEMINI'] as const;
export type AiProvider = (typeof AI_PROVIDERS)[number];

export function isAiProvider(value: unknown): value is AiProvider {
  return typeof value === 'string' && (AI_PROVIDERS as readonly string[]).includes(value);
}

export interface ConnectionResult {
  ok: boolean;
  message: string;
}

const TEST_TIMEOUT_MS = 8_000;
const COMPLETE_TIMEOUT_MS = 60_000;

/** A read-only "list models" call per provider. */
function testRequest(provider: AiProvider, key: string): { url: string; headers: HeadersInit } {
  switch (provider) {
    case 'ANTHROPIC':
      return {
        url: 'https://api.anthropic.com/v1/models?limit=1',
        headers: { 'x-api-key': key, 'anthropic-version': '2023-06-01' },
      };
    case 'OPENAI':
      return {
        url: 'https://api.openai.com/v1/models',
        headers: { authorization: `Bearer ${key}` },
      };
    case 'GEMINI':
      return {
        url: 'https://generativelanguage.googleapis.com/v1beta/models?pageSize=1',
        headers: { 'x-goog-api-key': key },
      };
  }
}

/** Checks a key against its provider without spending tokens. */
export async function testProviderKey(provider: AiProvider, key: string): Promise<ConnectionResult> {
  const { url, headers } = testRequest(provider, key);
  try {
    const response = await fetch(url, {
      method: 'GET',
      headers,
      redirect: 'error',
      signal: AbortSignal.timeout(TEST_TIMEOUT_MS),
    });
    if (response.ok) return { ok: true, message: 'The provider accepted this key.' };
    // Gemini answers an invalid key with 400.
    if ([400, 401, 403].includes(response.status)) {
      return {
        ok: false,
        message: 'The provider rejected this key. Check that it is correct and not revoked.',
      };
    }
    if (response.status === 429) {
      return { ok: true, message: 'The key is valid, but the provider is rate limiting it now.' };
    }
    return {
      ok: false,
      message: `The provider answered with an unexpected status (${response.status}).`,
    };
  } catch {
    return { ok: false, message: 'Could not reach the provider. Try again shortly.' };
  }
}

export interface AiTextRequest {
  system: string;
  user: string;
  maxTokens: number;
}

export interface AiTextResult {
  text: string;
  inputTokens: number;
  outputTokens: number;
}

export class AiUnavailableError extends Error {}

function completeRequest(
  provider: AiProvider,
  model: string,
  key: string,
  input: AiTextRequest,
): [string, RequestInit] {
  const json = { 'content-type': 'application/json' };
  switch (provider) {
    case 'ANTHROPIC':
      return [
        'https://api.anthropic.com/v1/messages',
        {
          method: 'POST',
          headers: { ...json, 'x-api-key': key, 'anthropic-version': '2023-06-01' },
          body: JSON.stringify({
            model,
            max_tokens: input.maxTokens,
            system: input.system,
            messages: [{ role: 'user', content: input.user }],
          }),
        },
      ];
    case 'OPENAI':
      return [
        'https://api.openai.com/v1/chat/completions',
        {
          method: 'POST',
          headers: { ...json, authorization: `Bearer ${key}` },
          body: JSON.stringify({
            model,
            max_completion_tokens: input.maxTokens,
            messages: [
              { role: 'system', content: input.system },
              { role: 'user', content: input.user },
            ],
          }),
        },
      ];
    case 'GEMINI':
      return [
        `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`,
        {
          method: 'POST',
          headers: { ...json, 'x-goog-api-key': key },
          body: JSON.stringify({
            systemInstruction: { parts: [{ text: input.system }] },
            contents: [{ role: 'user', parts: [{ text: input.user }] }],
            generationConfig: { maxOutputTokens: input.maxTokens },
          }),
        },
      ];
  }
}

const num = (value: unknown) => (typeof value === 'number' && Number.isFinite(value) ? value : 0);

function readAnswer(provider: AiProvider, body: Record<string, unknown>): AiTextResult {
  let text: unknown;
  let inputTokens = 0;
  let outputTokens = 0;
  if (provider === 'ANTHROPIC') {
    const content = body.content as { type?: string; text?: string }[] | undefined;
    text = content?.find((part) => part.type === 'text')?.text;
    const usage = body.usage as Record<string, unknown> | undefined;
    inputTokens = num(usage?.input_tokens);
    outputTokens = num(usage?.output_tokens);
  } else if (provider === 'OPENAI') {
    const choices = body.choices as { message?: { content?: string } }[] | undefined;
    text = choices?.[0]?.message?.content;
    const usage = body.usage as Record<string, unknown> | undefined;
    inputTokens = num(usage?.prompt_tokens);
    outputTokens = num(usage?.completion_tokens);
  } else {
    const candidates = body.candidates as { content?: { parts?: { text?: string }[] } }[] | undefined;
    text = candidates?.[0]?.content?.parts?.map((part) => part.text ?? '').join('');
    const usage = body.usageMetadata as Record<string, unknown> | undefined;
    inputTokens = num(usage?.promptTokenCount);
    outputTokens = num(usage?.candidatesTokenCount);
  }
  if (typeof text !== 'string' || !text.trim()) {
    throw new AiUnavailableError('The AI service returned an empty answer. Please try again.');
  }
  return { text, inputTokens, outputTokens };
}

/** One text completion. Throws AiUnavailableError with a user-safe message. */
export async function completeText(
  provider: AiProvider,
  model: string,
  key: string,
  input: AiTextRequest,
): Promise<AiTextResult> {
  let response: Response;
  try {
    const [url, init] = completeRequest(provider, model, key, input);
    response = await fetch(url, {
      ...init,
      redirect: 'error',
      signal: AbortSignal.timeout(COMPLETE_TIMEOUT_MS),
    });
  } catch {
    throw new AiUnavailableError('The AI service did not respond. Please try again.');
  }
  if (!response.ok) {
    if (response.status === 429) {
      throw new AiUnavailableError('The AI service is busy right now. Please try again shortly.');
    }
    throw new AiUnavailableError('The AI service could not complete the request.');
  }
  return readAnswer(provider, (await response.json()) as Record<string, unknown>);
}
