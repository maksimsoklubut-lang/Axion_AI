"""One explicitly authorized, synthetic, non-streaming request to a chosen provider.
No secrets or raw response bodies are printed or stored. A successful probe is not a
guarantee that streaming, Axion quotas, or longer requests will work."""
import argparse, getpass, json, re, time, urllib.error, urllib.request

parser=argparse.ArgumentParser(description=__doc__)
parser.add_argument("provider", choices=("google","openrouter","zai"))
parser.add_argument("--model", default=None)
args=parser.parse_args()
defaults={"google":"gemini-3.5-flash-lite","zai":"glm-4.7-flash"}
model=args.model or defaults.get(args.provider)
if not model: parser.error("Choose an exact OpenRouter model with --model provider/model:free")
if args.provider=="openrouter" and not re.fullmatch(r"[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+:free",model):
    parser.error("Only exact :free OpenRouter models are supported.")
if args.provider!="openrouter" and not re.fullmatch(r"[A-Za-z0-9_.-]+",model):
    parser.error("Invalid model ID.")
if input("One request may consume quota or cost money. Run with an authorized key? [y/N] ").strip().lower()!="y":
    raise SystemExit("Cancelled.")
key=getpass.getpass("API key (hidden): ").strip()
if not key: raise SystemExit("No key.")
headers={"Content-Type":"application/json"}
prompt="Reply with exactly OK."
if args.provider=="google":
    url="https://generativelanguage.googleapis.com/v1beta/models/"+model+":generateContent"
    headers["x-goog-api-key"]=key
    body={"contents":[{"role":"user","parts":[{"text":prompt}]}],"generationConfig":{"maxOutputTokens":128}}
else:
    url="https://openrouter.ai/api/v1/chat/completions" if args.provider=="openrouter" else "https://api.z.ai/api/paas/v4/chat/completions"
    headers["Authorization"]="Bearer "+key
    body={"model":model,"messages":[{"role":"user","content":prompt}],"stream":False,"max_tokens":128}
    if args.provider=="openrouter":
        body["provider"]={"max_price":{"prompt":0,"completion":0,"request":0},"data_collection":"deny","zdr":True,"allow_fallbacks":False}
class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self,*a,**k): return None
def safe_code(value):
    s=str(value)
    return s if re.fullmatch(r"\d{3,5}",s) else None
start=time.monotonic()
try:
    req=urllib.request.Request(url,json.dumps(body).encode(),headers=headers,method="POST")
    try:
        response=urllib.request.build_opener(NoRedirect()).open(req,timeout=60)
    except urllib.error.HTTPError as error:
        response=error
    with response:
        status=response.code
        raw=response.read(32769)
    try: result=json.loads(raw) if len(raw)<=32768 else {}
    except (ValueError,UnicodeError): result={}
    if not isinstance(result,dict): result={}
    error=result.get("error")
    code=safe_code(error.get("code")) if isinstance(error,dict) else safe_code(result.get("code"))
    if args.provider=="google":
        candidate=(result.get("candidates") or [{}])[0]
        finish=candidate.get("finishReason")
        text_present=any(isinstance(p.get("text"),str) and p.get("text").strip() and not p.get("thought") for p in (candidate.get("content") or {}).get("parts",[]))
    else:
        candidate=(result.get("choices") or [{}])[0]
        finish=candidate.get("finish_reason")
        text_present=bool((candidate.get("message") or {}).get("content"))
    known={"STOP","MAX_TOKENS","SAFETY","stop","length","content_filter","tool_calls"}
    print(json.dumps({"provider":args.provider,"model":model,"http":status,"provider_code":code,"finish_reason":finish if isinstance(finish,str) and finish in known else None,"text_present":bool(text_present),"seconds":round(time.monotonic()-start,2)}))
except Exception as error:
    print(json.dumps({"provider":args.provider,"model":model,"transport_error":type(error).__name__,"seconds":round(time.monotonic()-start,2)}))
