// POST /functions/v1/ai-settings
// Body: { "action": "test", "provider": "ANTHROPIC" | "OPENAI" | "GEMINI" }
//
// Checks the stored API key against the provider (a free "list models" call)
// and records the outcome. Everything else in AI settings is a plain RPC; this
// lives in an Edge Function because it needs the decrypted key and the network.

import { isAiProvider, testProviderKey } from '../_shared/ai/providers.ts';
import { getProviderKey } from '../_shared/ai/runtime.ts';
import { handle, HttpError, json, readJsonBody } from '../_shared/http.ts';
import { requireAdmin, requireCaller, serviceClient } from '../_shared/supabase.ts';

Deno.serve(
  handle(async (req) => {
    const caller = await requireCaller(req);
    await requireAdmin(caller);

    const body = await readJsonBody(req);
    if (body.action !== 'test') {
      throw new HttpError(400, 'bad_request', 'Unknown action.');
    }
    if (!isAiProvider(body.provider)) {
      throw new HttpError(400, 'bad_request', 'Unknown provider.');
    }
    const provider = body.provider;
    const testedAt = new Date().toISOString();

    const service = serviceClient();
    const key = await getProviderKey(service, provider);
    if (!key) {
      return json({
        provider,
        ok: false,
        message: 'No usable API key is stored for this provider (missing or turned off).',
        tested_at: testedAt,
      });
    }

    const result = await testProviderKey(provider, key);
    await service.rpc('ai_service_record_test', { p_provider: provider, p_ok: result.ok });

    return json({ provider, ok: result.ok, message: result.message, tested_at: testedAt });
  }),
);
