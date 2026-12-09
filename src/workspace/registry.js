export const GUEST_GEMMA_IDS=['gemma-4-26b-a4b-it','gemma-4-31b-it'];
export const isGuestGemma=id=>GUEST_GEMMA_IDS.includes(id);
export const models = [
  {
    id: 'auto',
    name: 'Auto',
    group: 'Маршрутизация',
    icon: 'layers',
    description: 'Kaggle в приоритете. В облаке модель выбирает Cloud Router.',
  },
  {
    id: 'local',
    name: 'Axion Local / Qwen4',
    group: 'Kaggle',
    icon: 'terminal',
    description: 'Локальный чат с рассуждениями, поиском и вложениями.',
  },
  {
    id: 'gemini-3-flash-preview',
    name: 'Gemini 3 Flash Preview',
    group: 'Google · Gemini',
    icon: 'spark',
    description: 'Предыдущая Preview-модель; доступность зависит от проекта. Возможны расходы. Требуется разрешение на новые модели.',
  },
  {
    id: 'gemini-3.6-flash',
    name: 'Gemini 3.6 Flash',
    group: 'Google · Gemini',
    icon: 'spark',
    description: 'Программирование и многошаговые задачи. Возможны расходы. Требуется разрешение на новые модели.',
  },
  {
    id: 'gemini-3.8-flash',
    name: 'Gemini 3.8 Flash',
    group: 'Google · Gemini',
    icon: 'spark',
    description: 'Продвинутое программирование и сложные задачи. Возможны расходы. Требуется разрешение на новые модели.',
  },
  {
    id: 'gemini-4-hydrogen',
    name: 'Gemini 4 Hydrogen',
    group: 'Google · Gemini',
    icon: 'spark',
    description: 'Новое поколение Gemini для быстрых и сложных задач. Возможны расходы. Требуется разрешение на новые модели.',
  },
  {
    id: 'gemini-3.5-flash-lite',
    name: 'Gemini 3.5 Flash-Lite',
    group: 'Google · Gemini',
    icon: 'spark',
    description: 'Текстовые задачи через Cloud Router.',
  },
  {
    id: 'gemini-3.1-flash-lite',
    name: 'Gemini 3.1 Flash-Lite',
    group: 'Google · Gemini',
    icon: 'spark',
    description: 'Облачная модель семейства Gemini для диалога.',
  },
  {
    id: 'gemma-4-26b-a4b-it',
    name: 'Gemma 4 26B-A4B',
    group: 'Google · Gemma',
    icon: 'layers',
    description: 'Инструкционная модель Gemma в облаке.',
  },
  {
    id: 'gemma-4-31b-it',
    name: 'Gemma 4 31B',
    group: 'Google · Gemma',
    icon: 'layers',
    description: 'Облачный текстовый диалог с Gemma 4 31B.',
  },
  {
    id: 'glm-4.7-flash',
    name: 'GLM-4.7-Flash',
    group: 'Z.ai',
    icon: 'spark',
    description: 'Бесплатная облачная модель GLM с переключаемым Thinking; до 128K токенов вывода по настройкам сервера.',
  },
];
export const advancedGoogleIds = ['gemini-3-flash-preview','gemini-3.6-flash','gemini-3.8-flash','gemini-4-hydrogen'];
export function isAdvancedGoogle(id) { return advancedGoogleIds.includes(id); }
export const cloudIds = models.filter((m) => m.id !== 'local' && m.id !== 'auto').map((m) => m.id);
export const modelName = (id, route) => models.find((m) => m.id === (id === 'glm-4.7-flash-thinking' ? 'glm-4.7-flash' : id))?.name || route?.nvidiaModels?.find(m=>m.id===id)?.name || route?.openrouterModels?.find(m=>m.id===id)?.name || (typeof id==='string' && id.startsWith('or:') ? id.slice(3) : undefined);
export function excludedOpenRouterModel(id) {
  return typeof id==='string' && /^(?:or:)?google\/gemma-4-(?:26b(?:-a4b)?|31b)(?:-it)?(?::free)?$/i.test(id);
}
export function explorerModels(route) {
  return [...models,...(route?.nvidiaModels||[]).map(m=>({...m,group:'NVIDIA NIM · Test',icon:'spark',description:'Экспериментальный текстовый API · '+m.max_tokens+' токенов максимум'})),...(route?.openrouterModels || []).filter(m=>!excludedOpenRouterModel(m.id)).map(m=>({...m,group:'OpenRouter · Free',icon:'spark',description:'Бесплатная текстовая модель · '+m.max_tokens+' токенов вывода максимум'}))];
}
export const THINKING_LABELS={auto:'Auto',off:'Off',on:'On',minimal:'Minimal',light:'Fast',low:'Low',medium:'Medium',high:'High',xhigh:'Extra High',max:'Maximum'};
export function thinkingModes(id,route) {
  if(!route || route.provider!=='gemini')return ['off','light','medium','high','xhigh'];
  if(id==='glm-4.7-flash')return ['off',...(route.routerVersion>=11?['on']:['medium'])];
  if(id==='auto')return ['auto'];
  if(id?.startsWith('nv:'))return [...new Set(['auto',...(route.nvidiaModels?.find(m=>m.id===id)?.thinking_modes||[]).filter(x=>Object.hasOwn(THINKING_LABELS,x))])];
  if(id?.startsWith('or:')) {
    const m=route.openrouterModels?.find(m=>m.id===id);
    if(Array.isArray(m?.thinking_modes))return [...new Set(['auto',...m.thinking_modes.filter(x=>Object.hasOwn(THINKING_LABELS,x))])];
    return m?.reasoning?['auto','medium']:['auto'];
  }
  const levels=route.googleThinkingLevels?.[id];
  return Array.isArray(levels)?['auto',...levels.filter(x=>['minimal','low','medium','high','xhigh'].includes(x))]:['auto'];
}
export function normalizeThinking(id,route,value) {
  const modes=thinkingModes(id,route);
  if(modes.includes(value))return value;
  return modes.includes('auto')?'auto':modes.includes('medium')?'medium':modes[0]||'auto';
}
export function supportsThinking(id,route) {return thinkingModes(id,route).length>1;}
export function cloudRequestModel(id, target, effort) {
  return id === 'glm-4.7-flash' && target?.legacyGlmThinking && effort !== 'off'
    ? 'glm-4.7-flash-thinking' : id;
}
export function outputCap(id, target) {
  return id === 'glm-4.7-flash' ? 131072 : target?.nvidiaModels?.find(m=>m.id===id)?.max_tokens || target?.openrouterModels?.find(m=>m.id===id)?.max_tokens || target?.max_tokens || 131072;
}
export function canSelect(id, route) {
  if(route?.guest)return isGuestGemma(id)&&route.models?.includes(id)===true;
  if (id === 'auto') return true;
  if (!route || excludedOpenRouterModel(id)) return false;
  return route.provider === 'gemini' ? !!route.models?.includes(id) : id === 'local';
}
export const sections = [
  ['home', 'Главная', 'grid'],
  ['chats', 'Чаты', 'chat'],
  ['projects', 'Проекты', 'archive'],
  ['research', 'Исследования', 'globe'],
  ['studio', 'Студия', 'layers'],
  ['files', 'Файлы', 'file'],
  ['agents', 'Агенты', 'branch'],
  ['library', 'Библиотека', 'book'],
  ['analytics', 'Статистика', 'activity'],
  ['community', 'Community Keys', 'archive'],
];
export const toolsList = [
  ['search', 'Web Search', 'globe', 'local'],
  ['deep', 'Deep Research', 'book', 'local'],
  ['document', 'Анализ документов', 'file', 'local'],
  ['image', 'Изображения', 'image', 'studio'],
  ['video', 'Видео', 'layers', 'studio'],
  ['python', 'Выполнение Python', 'code', 'preview'],
  ['voice', 'Голосовой режим', 'activity', 'preview'],
  ['agents', 'AI Agents', 'branch', 'agents'],
  ['projects', 'Работа с проектами', 'archive', 'projects'],
];
export const interfaceDefaults = {
  interface:'simple',
  accent: 'violet',
  lite: 'false',
  homeTools: 'true',
  homeRecent: 'true',
  homeProjects: 'true',
  homeStatus: 'true',
};
