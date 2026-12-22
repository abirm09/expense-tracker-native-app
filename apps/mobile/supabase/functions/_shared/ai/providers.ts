// Provider list and connection tester, ported from Career Bridge. Keys are only
// ever sent in a header and never logged. Model calls live in chat.ts.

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
