# Axion: Gemini fallback while Kaggle is offline

This is an experimental, restricted developer mode, not a public Gemini service. Gemini 3.5 Flash-Lite is selected only when no live Kaggle endpoint exists and the signed-in user passes the cloud health check. A local request is not silently retried on Google after it starts. Text/history is sent to Google only after the browser warns the user and gets confirmation. Files, local tools and web research are not supported in this mode.

## Deployment

1. In Supabase SQL Editor run the complete [axion_gemini_quota.sql](axion_gemini_quota.sql) once. This adds a separate quota table and service-role-only reservation RPC. Existing chat and server tables are untouched.
2. In Edge Functions, create a function named `axion-gemini`. Copy the complete [index.ts](functions/axion-gemini/index.ts) into its editor and deploy. The function independently validates every user's bearer token through Supabase Auth. If the gateway's legacy JWT verifier rejects valid signed-in requests, disable that gateway check for this function only; never remove the function's own user authentication.
3. In Edge Function Secrets (not public site config), set:
   - `GEMINI_API_KEY`: your Google AI Studio API key.
   - `AXION_GEMINI_ALLOWED_EMAILS`: comma-separated email addresses of your own authorized adult developer/test accounts, using their confirmed Supabase Auth email.
   - `AXION_GEMINI_ENABLED`: `true` after reviewing the Google API terms and verifying the key/project.
   The standard Supabase URL, legacy anon and service role secrets are supplied by the Edge Function environment. If any required secret is missing, the cloud route fails closed.
4. Sign in to Axion with an allowed account. Turn off Kaggle, reload the site, and check for the "Gemini · облако" status. Send a short non-sensitive test message and verify the response and history. Restart Kaggle and verify that the local route is selected again. Test an unlisted account: it must not have cloud access.

## Limits

Default app-level caps are deliberately conservative: 5 requests globally per rolling minute, 100 globally per rolling 24 hours, 2 per account per minute, 20 per account per 24 hours. Attempts count even if Google returns an error. The SQL advisory transaction lock makes quota reservation atomic across Edge Function instances. The cap is not a guarantee of Google's model quota or cost; Google may impose stricter limits. The cloud response is capped at 4096 output tokens and context is capped at 80,000 characters, with at most 79 messages. The server does not store prompts in its quota table. The usual Supabase chat history continues to be stored by the frontend.

Google's current API terms require Paid Services when API clients are made available to users in the EEA, UK or Switzerland and restrict use to professional/business purposes and adults. Do not expose this experiment to the general public or minors. Review https://ai.google.dev/gemini-api/terms and your billing/quota before activation. Never put the Google API key in GitHub or browser code.

To disable cloud access, change `AXION_GEMINI_ENABLED` to `false` in Supabase secrets. The function refuses new requests even if the UI has a cached health result. Local Kaggle remains independent.
