# NVIDIA NIM (router v12)
Experimental server-side integration for internal development and evaluation only. See https://docs.api.nvidia.com/nim/docs/product and https://developer.nvidia.com/legal/terms. Hosted trial endpoints are not for production/end-user serving; ensure your actual license allows the access and each named tester before enabling. No public sharing, no Community Keys or rotation. Production requires appropriate licensed hosting.
1. Get a dedicated API key at https://build.nvidia.com/explore/discover (Get API Key). Never paste it into chat or GitHub.
2. Run supabase/axion_nvidia_quota_v1.sql in Supabase SQL Editor.
3. Deploy full index.ts to smart-worker, merge frontend.
4. Only after reviewing terms set NVIDIA_API_KEY, AXION_NVIDIA_ENABLED=true, AXION_NVIDIA_TERMS_CONFIRMED=true, AXION_NVIDIA_ALLOWED_EMAILS=comma-separated exact confirmed tester emails. Existing overall cloud access settings still apply; GEMINI_API_KEY and AXION_GEMINI_ENABLED still required as before. Empty NVIDIA allowlist denies everyone; no wildcard. NVIDIA stays invisible to other accounts.
5. Turn off Kaggle as needed (existing routing prioritizes Kaggle); select NVIDIA NIM model and consent to test request. Models configured from official hosted model API references, not verified per key.
Models and Axion output caps:
- DeepSeek V4 Pro: deepseek-ai/deepseek-v4-pro, 16384 tokens, auto/off/high/max
- DeepSeek V4 Flash: deepseek-ai/deepseek-v4-flash, 16384 tokens, auto/off/high/max
- Nemotron 3 Ultra 550B: nvidia/nemotron-3-ultra-550b-a55b, 32768 tokens, auto/off/medium/high
- Nemotron 3.5 Super VL 120B: nvidia/nemotron-3.5-super-vl-120b-a12b, 32768 tokens, auto/off/low/high
- GPT-OSS 120B: openai/gpt-oss-120b, 4096 tokens, auto/low/medium/high
Super VL is text-only in Axion, capped conservatively at 32768. GPT-OSS hosted endpoint specifies 4096. Auto leaves reasoning_effort absent; Off maps to none only when supported. Input estimate 32000 bytes plus overhead; 120-second timeout. SSE streaming and sanitized errors; 202 pending returns unavailable without polling/retry. Existing API quota applies; extra independent Axion trial guard 100 attempts/rolling 24h and 5/min total, 50/day and 3/min per tester. Not a claim about NVIDIA's actual quotas. No automatic fallback or credential rotation. Live tests required for entitlement, model params, streaming and quota; no Deno typecheck or deployed tests yet.
