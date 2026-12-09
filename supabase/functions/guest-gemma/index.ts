// Explicitly public, text-only demo. No access to account data, community keys or smart-worker.
const origin='https://maksimsoklubut-lang.github.io';
const ids=['gemma-4-26b-a4b-it','gemma-4-31b-it'];
const cors={'Access-Control-Allow-Origin':origin,'Access-Control-Allow-Headers':'apikey, content-type, authorization','Access-Control-Allow-Methods':'GET, POST, OPTIONS','Cache-Control':'no-store','Vary':'Origin'};
const json=(value:unknown,status=200)=>new Response(JSON.stringify(value),{status,headers:{...cors,'Content-Type':'application/json'}});
const env=(k:string)=>Deno.env.get(k)||'';
async function boundedBody(req: Request) {
  const reader = req.body?.getReader();
  if (!reader) throw Error('body');
  const decoder = new TextDecoder('utf-8', { fatal: true });
  let n = 0, raw = '';
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      n += value.length;
      if (n > 64000) throw Error('size');
      raw += decoder.decode(value, { stream: true });
    }
    return JSON.parse(raw + decoder.decode());
  } finally { await reader.cancel().catch(() => {}); }
}


function validInput(p:any){
  if(!p||!ids.includes(p.cloud_model)||p.guest_consent!==true||!Array.isArray(p.messages)||!p.messages.length||p.messages.length>39)return false;
  return p.messages.every((m:any,i:number)=>m&&m.role===(i%2===0?'user':'assistant')&&typeof m.content==='string'&&m.content.trim()&&!m.attachment_ids?.length)&&p.messages.at(-1).role==='user';
}
Deno.serve(async(req)=>{
  if(req.headers.get('Origin')!==origin)return json({error:'origin'},403);
  if(req.method==='OPTIONS')return new Response(null,{status:204,headers:cors});
  if(!['GET','POST'].includes(req.method))return json({error:'method'},405);
  const key=env('AXION_GUEST_GEMMA_API_KEY'),base=env('SUPABASE_URL'),admin=env('SUPABASE_SERVICE_ROLE_KEY');
  if(env('AXION_GUEST_GEMMA_ENABLED')!=='true'||env('AXION_GUEST_GEMMA_TERMS_CONFIRMED')!=='true'||!key||!base||!admin)return json({error:'guest_disabled'},503);
  if(req.method==='GET')return json({available:true,guest:true,models:ids,max_tokens:2048});
  let p:any;try{p=await boundedBody(req);}catch{return json({error:'invalid_body'},400);}
  if(!validInput(p))return json({error:'guest_model_or_consent'},403);
  const estimate=p.messages.reduce((n:number,m:any)=>n+new TextEncoder().encode(m.content).length+64,512);
  if(estimate>12000)return json({error:'context_limit'},400);
  const budget=Math.floor(Math.min(2048,Math.max(64,Number(p.max_new_tokens)||2048)));
  const level=p.reasoning_effort==='high'?'HIGH':p.reasoning_effort==='minimal'?'MINIMAL':null;
  // Global atomic quota is the security boundary, not Origin or a client-supplied identity.
  try{
    const reserve=await fetch(base+'/rest/v1/rpc/axion_guest_gemma_reserve',{method:'POST',headers:{apikey:admin,Authorization:'Bearer '+admin,'Content-Type':'application/json'},body:JSON.stringify({p_input:estimate}),signal:AbortSignal.timeout(8000),redirect:'error'});
    if(!reserve.ok)return json({error:'quota_unavailable'},503);
    const result=await reserve.json();
    if(result!=='ok')return json({error:result==='global_quota'?'global_quota':'quota_unavailable'},result==='global_quota'?429:503);
  }catch{return json({error:'quota_unavailable'},503);}
  const abort=new AbortController(),timer=setTimeout(()=>abort.abort(),90000);
  req.signal.addEventListener('abort',()=>abort.abort(),{once:true});
  let upstream:Response;
  try{
    upstream=await fetch('https://generativelanguage.googleapis.com/v1beta/models/'+p.cloud_model+':streamGenerateContent?alt=sse',{
      method:'POST',headers:{'x-goog-api-key':key,'Content-Type':'application/json'},redirect:'error',signal:abort.signal,
      body:JSON.stringify({systemInstruction:{parts:[{text:'You are Gemma 4 in Axion guest mode. Answer in the user language. No web, files or external tools.'}]},contents:p.messages.map((m:any)=>({role:m.role==='assistant'?'model':'user',parts:[{text:m.content}]})),generationConfig:{maxOutputTokens:budget,candidateCount:1,...(level?{thinkingConfig:{thinkingLevel:level,includeThoughts:level==='HIGH'}}:{})}})
    });
  }catch{clearTimeout(timer);return json({error:'guest_upstream'},502);}
  if(!upstream.ok||!upstream.body||!upstream.headers.get('content-type')?.includes('text/event-stream')){
    clearTimeout(timer);await upstream.body?.cancel().catch(()=>{});
    return json({error:'guest_upstream'},upstream.status===429?429:502);
  }
  const reader=upstream.body.getReader(),enc=new TextEncoder(),dec=new TextDecoder();
  const stream=new ReadableStream<Uint8Array>({
    async start(controller){
      let content='',reason='',rest='',finish='',tokens:number|undefined,input_tokens:number|undefined,reasoning_tokens:number|undefined;
      const started=Date.now();
      const emit=(event:unknown)=>controller.enqueue(enc.encode(JSON.stringify(event)+'\n'));
      function parse(block:string){
        const raw=block.split(/\r?\n/).filter(l=>l.startsWith('data:')).map(l=>l.slice(5).trimStart()).join('\n');
        if(!raw||raw==='[DONE]')return;
        const e=JSON.parse(raw);if(e.error)throw Error('upstream');
        const c=e.candidates?.[0];
        for(const part of c?.content?.parts||[]){
          if(typeof part.text!=='string')continue;
          if(part.thought===true){reason+=part.text;emit({type:'delta',reason:part.text});}
          else{content+=part.text;emit({type:'delta',content:part.text});}
          if(content.length+reason.length>250000)throw Error('size');
        }
        if(c?.finishReason)finish=c.finishReason;
        if(Number.isFinite(e.usageMetadata?.candidatesTokenCount))tokens=e.usageMetadata.candidatesTokenCount;
        if(Number.isFinite(e.usageMetadata?.promptTokenCount))input_tokens=e.usageMetadata.promptTokenCount;
        if(Number.isFinite(e.usageMetadata?.thoughtsTokenCount))reasoning_tokens=e.usageMetadata.thoughtsTokenCount;
      }
      try{
        emit({type:'start',model:p.cloud_model,thinking_mode:level?.toLowerCase()||'auto'});
        while(true){
          const {done,value}=await reader.read();if(done)break;
          rest+=dec.decode(value,{stream:true});if(rest.length>500000)throw Error('size');
          const blocks=rest.split(/\r?\n\r?\n/);rest=blocks.pop()||'';for(const b of blocks)parse(b);
        }
        rest+=dec.decode();if(rest.trim())parse(rest);
        if(!finish||!content.trim())throw Error('incomplete');
        emit({type:'done',content,reason,tokens,input_tokens,reasoning_tokens,model:p.cloud_model,thinking_mode:level?.toLowerCase()||'auto',total_s:(Date.now()-started)/1000,hit_limit:finish!=='STOP',artifacts:[]});
        controller.close();
      }catch{try{emit({type:'error',error:'guest_upstream'});controller.close();}catch{}}
      finally{clearTimeout(timer);await reader.cancel().catch(()=>{});}
    },
    cancel(){clearTimeout(timer);abort.abort();void reader.cancel().catch(()=>{});}
  });
  return new Response(stream,{headers:{...cors,'Content-Type':'application/x-ndjson; charset=utf-8'}});
});
