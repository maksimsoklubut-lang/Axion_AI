// Advisory only: this counter never grants API access or limits requests.
const KEY='axion-guest-reminder-v1';
export function createGuestReminder(storage){
 let count=0;
 return {
  completed(){
   try{
    const raw=storage?.getItem(KEY);
    if(raw!==null&&raw!==undefined&&/^[0-4]$/.test(raw))count=Number(raw);
   }catch{}
   count=(count+1)%5;
   try{storage?.setItem(KEY,String(count));}catch{}
   return count===0;
  }
 };
}
export function guestDiagnostic(status,error){
 if(status===401)return 'Гостевой сервер требует JWT. Проверьте Verify JWT для guest-gemma.';
 if(status===404)return 'Функция guest-gemma не найдена. Проверьте развёртывание.';
 if(error==='guest_disabled')return 'Гостевой сервер отключён. Проверьте настройки guest-gemma.';
 if(status===403)return 'Гостевой сервер отклонил запрос. Проверьте CORS и адрес сайта.';
 if(status===429)return 'Гостевой сервер временно ограничил запросы. Попробуйте позже.';
 if(status)return 'Гостевой сервер недоступен (HTTP '+status+'). Попробуйте позже.';
 return 'Нет связи с гостевым сервером. Проверьте соединение и повторите.';
}
