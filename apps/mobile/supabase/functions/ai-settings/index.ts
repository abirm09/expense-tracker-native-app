// POST /functions/v1/ai-settings
// Body: { "action": "test", "provider": "ANTHROPIC" | "OPENAI" | "GEMINI", "scope": "own" | "shared" }
//
// Checks a stored API key against the provider (a free "list models" call) and
// records the outcome. "own" tests the caller's key; "shared" tests the app
// owner's key and needs an admin. Everything else in AI settings is a plain
// RPC; this lives in an Edge Function because it needs the decrypted key.

import { isAiProvider, testProviderKey } from '../_shared/ai/providers.ts';
import { getProviderKey } from '../_shared/ai/runtime.ts';
import { handle, HttpError, json, readJsonBody } from '../_shared/http.ts';
import { requireAdmin, requireCaller, serviceClient } from '../_shared/supabase.ts';

Deno.serve(
  handle(async (req) => {
    const caller = await requireCaller(req);
    const body = await readJsonBody(req);
    if (body.action !== 'test') {
      throw new HttpError(400, 'bad_request', 'Unknown action.');
    }
    if (!isAiProvider(body.provider)) {
      throw new HttpError(400, 'bad_request', 'Unknown provider.');
    }
    if (body.scope !== 'own' && body.scope !== 'shared') {
      throw new HttpError(400, 'bad_request', 'Unknown scope.');
    }
    const shared = body.scope === 'shared';
    if (shared) await requireAdmin(caller);

    const provider = body.provider;
    const testedAt = new Date().toISOString();

    const service = serviceClient();
    const key = await getProviderKey(service, provider, shared ? undefined : caller.user.id);
    if (!key) {
      return json({
        provider,
        ok: false,
        message: 'No usable API key is stored for this provider (missing or turned off).',
        tested_at: testedAt,
      });
    }

    const result = await testProviderKey(provider, key);
    if (shared) {
      await service.rpc('ai_service_record_test', { p_provider: provider, p_ok: result.ok });
    } else {
      await service.rpc('ai_service_record_user_test', {
        p_user: caller.user.id,
        p_provider: provider,
        p_ok: result.ok,
      });
    }

    return json({ provider, ok: result.ok, message: result.message, tested_at: testedAt });
  }),
);
