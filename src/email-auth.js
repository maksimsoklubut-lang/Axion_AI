export const authModes=['signin','signup','forgot','resend'];
export function validPassword(value){return typeof value==='string'&&value.length>=8&&value.length<=128;}
export function authMessage(error,mode){
 const code=error?.code;
 const status=error?.status;
 if(code==='over_email_send_rate_limit')return 'Лимит отправки писем исчерпан. Подождите и проверьте Authentication → Rate Limits.';
 if(code==='over_request_rate_limit'||status===429)return 'Слишком много попыток. Попробуйте позже.';
 if(code==='email_not_confirmed'||error?.message==='confirmation_required')return 'Подтвердите адрес по ссылке из письма. Если письма нет, нажмите «Отправить подтверждение повторно».';
 if(code==='invalid_credentials')return 'Неверный email или пароль. Если раньше входили через Google, попробуйте Google или «Забыли пароль?».';
 if(code==='email_address_not_authorized')return 'Supabase не разрешает отправку на этот адрес. Проверьте Custom SMTP (стандартный SMTP только для участников проекта).';
 if(code==='email_address_invalid'||code==='validation_failed')return 'Проверьте адрес email и заполненные поля.';
 if(code==='weak_password')return 'Пароль не соответствует требованиям безопасности. Выберите более надёжный.';
 if(code==='email_provider_disabled'||code==='signup_disabled')return 'Вход или регистрация по email отключены в настройках Supabase.';
 if(code==='captcha_failed')return 'Supabase требует проверку CAPTCHA. Администратору нужно настроить её интеграцию на сайте.';
 if(code==='otp_expired'||code==='flow_state_expired'||code==='flow_state_not_found')return 'Ссылка истекла или уже использована. Запросите новое письмо.';
 if(code==='request_timeout'||status===504)return 'Сервер не ответил вовремя. Если запрашивали письмо, проверьте настройки SMTP и журнал Auth.';
 if(status>=500&&status<600)return 'Ошибка сервера Supabase Auth (HTTP '+status+'). Проверьте Auth Logs и, если запрос связан с письмом, SMTP.';
 if(error?.name==='AuthRetryableFetchError'||error?.name==='TypeError')return 'Нет связи с Supabase Auth. Проверьте сеть и повторите.';
 if(mode==='signin')return 'Не удалось войти. Проверьте email и пароль или восстановите пароль.';
 if(mode==='reset')return 'Не удалось изменить пароль. Запросите новую ссылку или выберите другой пароль.';
 return 'Не удалось выполнить запрос. Проверьте соединение и повторите позже.';
}
export function callbackURL(location,mode){
 return location.origin+location.pathname+(mode==='recovery'?'?axion_auth=recovery':'');
}
