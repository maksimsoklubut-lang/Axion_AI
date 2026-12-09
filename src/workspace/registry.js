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
];
export const cloudIds = models.filter((m) => m.id !== 'local' && m.id !== 'auto').map((m) => m.id);
export const modelName = (id) => models.find((m) => m.id === id)?.name;
export function canSelect(id, route) {
  if (id === 'auto') return true;
  if (!route) return false;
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
  accent: 'violet',
  lite: 'false',
  homeTools: 'true',
  homeRecent: 'true',
  homeProjects: 'true',
  homeStatus: 'true',
};
