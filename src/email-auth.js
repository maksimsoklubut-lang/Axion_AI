export const authModes=['signin','signup','forgot'];
export function validPassword(value){return typeof value==='string'&&value.length>=8&&value.length<=128;}
export function authMessage(error,mode){
 const code=error?.code;
 if(code==='over_email_send_rate_limit'||code==='over_request_rate_limit'||error?.status===429)return 'Слишком много попыток. Попробуйте позже.';
 if(code==='email_not_confirmed')return 'Подтвердите адрес по ссылке из письма, затем войдите.';
 if(code==='weak_password')return 'Пароль не соответствует требованиям безопасности. Выберите более надёжный.';
 if(code==='email_provider_disabled'||code==='signup_disabled')return 'Регистрация по email пока недоступна.';
 if(mode==='signin')return 'Не удалось войти. Проверьте email и пароль или восстановите пароль.';
 if(mode==='reset')return 'Не удалось изменить пароль. Запросите новую ссылку или выберите другой пароль.';
 return 'Не удалось выполнить запрос. Проверьте соединение и повторите позже.';
}
export function callbackURL(location,mode){
 return location.origin+location.pathname+(mode==='recovery'?'?axion_auth=recovery':'');
}
