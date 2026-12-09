# GLM cloud integration (v5)

1. Create a Z.ai API key at https://z.ai/manage-apikey/apikey-list and check its actual free quota.
2. Run `supabase/axion_zai_quota_v5.sql` in Supabase SQL Editor. This creates independent Z.ai usage/lease tables and RPCs; it does not change Google limits.
3. Add Edge Function secrets `ZAI_API_KEY` and `AXION_ZAI_ENABLED=true`. Keep existing Gemini secrets, auth mode and allowlist. Do not put the key into GitHub or browser JS.
4. The published frontend calls **smart-worker**. Compare the deployed function with the repository source before replacing it (repo path `supabase/functions/axion-gemini/index.ts`). Back up deployed code; apply the updated source to the existing **smart-worker** and deploy with its current auth settings. Do not create a second endpoint. Deploy frontend changes from this branch after review.
5. With Kaggle offline, sign in and choose GLM-4.7-Flash Instant or Thinking. Test a short message, a math question, cancel, and test a second user. Check that Google models and local Kaggle still work.

Both selections route to the same free model ID `glm-4.7-flash` with the official thinking flag. Existing NDJSON protocol transports content and reasoning independently. Auto remains Google-only; no silent cross-provider fallback. Cloud remains text-only. Existing Google key/enable flag is still required by the cloud route; GLM is opt-in. The app allows one simultaneous GLM request globally (120-second expiry, release on end), 100 attempts/user/24h and 10 attempts/user/minute, and a conservative input budget of 100000 bytes plus overhead; these are app-side guardrails, not Z.ai's advertised limits. Provider 429 is authoritative. Output cap remains 4096; lengthy thinking can exhaust it. Cloud health advertises configuration, not verified upstream access. Existing authenticated/allowlist policy remains unchanged.

Rollback: set AXION_ZAI_ENABLED=false; if needed restore previous deployed function. The additive SQL can remain. No live API/SQL/browser execution was performed as part of this change.
