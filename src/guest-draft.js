// Explicitly saved only when a guest starts OAuth, in this browser tab.
const KEY='axion-oauth-draft-v1', TTL=30*60*1000, MAX=80000;
export function saveGuestDraft(storage,text,now=Date.now()){
  try {
    if(typeof text!=='string'||!text.trim()||text.length>MAX){storage.removeItem(KEY);return false;}
    storage.setItem(KEY,JSON.stringify({text,at:now}));return true;
  }catch{return false;}
}
export function takeGuestDraft(storage,now=Date.now()){
  try {
    const raw=storage.getItem(KEY);storage.removeItem(KEY);
    if(!raw)return '';
    const p=JSON.parse(raw);
    return typeof p.text==='string' && p.text.length<=MAX && Number.isFinite(p.at) && p.at<=now && now-p.at<=TTL?p.text:'';
  }catch{return '';}
}
export function clearGuestDraft(storage){try{storage.removeItem(KEY)}catch{}}
export function composerCanSubmit({locked,owner,ready,text,attachments=0}){
  return !locked && (!!String(text||'').trim() || (!!owner&&attachments>0)) && (!owner||ready);
}
