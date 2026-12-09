# Axion v4 — Cloud Router
This release extends the existing axion-gemini Edge Function. It is an allowlisted development/test mode only. No public access, billing changes, new keys, or Kaggle changes are required.

## Deploy in this order

1. Confirm the API key belongs to the AI Studio project whose quotas you inspected. Keep GEMINI_API_KEY and AXION_GEMINI_ALLOWED_EMAILS unchanged.
2. Run the entire `supabase/axion_cloud_router_v4.sql` in Supabase SQL Editor. This is additive to the already installed quota SQL. Never delete the old usage table or RPC.
3. In the existing Edge Function **axion-gemini**, replace index.ts with the updated `supabase/functions/axion-gemini/index.ts` and deploy. Keep the existing authentication settings and server-side secrets. Do not create another API key or function.
4. Sign in to Axion with the permitted developer account and reload the site while Kaggle is offline. The cloud model selector only appears once the new function reports its model list.
5. Test each of the four models with a short, non-sensitive message. The model name in the response metadata must match the routed model. Allow time between requests to respect the two-per-minute account limit. The fifth daily request can be used to test Auto. Verify history persists and Kaggle still takes priority when restarted.

## Model choice

The default remains Gemini 3.5 Flash-Lite. The selector offers the four explicit model IDs and Auto. Auto is a simple context-size heuristic, not a learned difficulty classifier: estimated input <=3000 selects Gemma 26B, <=10000 selects Gemma 31B, otherwise Gemini 3.5 Flash-Lite. No automatic retry to another model on quota failure; Google remains the authority on quota and availability. Gemini 3.1 is selectable manually. An old Edge Function without the new health response continues to work as before.

## Quotas

All four models share an account limit of 5 attempts per rolling 24 hours and 2 per rolling minute. The existing development-wide caps remain 100 per rolling 24 hours and 5 per rolling minute. Model-specific ceilings are 13 RPM / 225000 estimated TPM / 450 RPD for each Gemini, and 27 RPM / 14400 estimated TPM / 12960 RPD for each Gemma. Model-day counters use America/Los_Angeles midnight; the minute counters roll. TPM reservations are conservative UTF-8 byte estimates with per-turn overhead, not exact token counts. The actual provider may return 429 earlier, especially if other clients share the Google project. Old calls remain counted toward account/global caps, and their previous model requests toward the original model RPD; historical exact input token counts are unavailable. All reserved attempts count, including errors. No silent rerouting on quota errors.

Output remains capped at 4096 tokens per request. Very long inputs to Gemma are rejected rather than silently deleting conversation context. The cloud remains text-only with no local attachments or search. This release does not implement voice, memory, or public access.

## Rollback

Redeploy the prior working Edge Function from GitHub commit 208b6eb1b9a517d0155d5b9bd511c0ffec220248. The additive quota migration can stay installed. Old frontend and function remain compatible with the migration.

## Verification status

Router and browser service mock checks were run; live Google API access, SQL execution, UI layout and full browser end-to-end testing require deployment. The model list returned by health describes configured models, not proven upstream availability.
