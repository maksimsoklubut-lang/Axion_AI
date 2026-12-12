import { $ } from '../ui.js';
import { readScoped, saveScoped } from '../workspace/components.js';
import { budget } from './runtime.js?v=resume-3';

const key = 'agent-defaults';
const defaults = {
  profile: 'eco',
  steps: 5,
  requests: '',
  tokens: '',
  seconds: '',
  approval: 'safe',
  research: false,
  repo: '',
  memory: false,
  reuse: false,
};
const explanations = {
  ask: 'Агент попросит разрешение перед каждым инструментом, включая чтение.',
  safe: 'Чтение и создание файлов выполняются сразу. Для изменения существующих данных и обращения к внешнему источнику агент спросит разрешение.',
  all: 'Агент самостоятельно использует включённые источники и может перезаписывать файлы задачи. Публикация в GitHub подтверждается отдельно.',
};
export function taskOptions(p) {
  if (!Object.hasOwn(explanations, p.approval)) throw Error('Выберите режим подтверждений.');
  if (
    typeof p.repo !== 'string' ||
    (p.repo && !/^[a-z\d][a-z\d-]{0,38}\/[a-z\d][\w.-]{0,99}$/i.test(p.repo))
  )
    throw Error('Укажите репозиторий в формате owner/repo.');
  return {
    limits: budget(p.profile, p.steps, {
      requests: p.requests,
      tokens: p.tokens,
      timeMs: p.seconds === '' ? undefined : Number(p.seconds) * 1000,
    }),
    permissions: {
      approval: p.approval,
      research: p.research === true,
      repo: p.repo,
      memory: p.memory === true,
    },
    reuse: p.reuse === true,
  };
}
export function readDefaults(owner) {
  const values = owner ? readScoped(owner, key, null) : null;
  const p = { ...defaults, ...values };
  try {
    taskOptions(p);
    return p;
  } catch {
    return { ...defaults };
  }
}
export function showAgentSettings(getOwner) {
  const owner = getOwner(),
    p = readDefaults(owner);
  const fields = {
    profile: 'agentProfile',
    steps: 'agentIterations',
    requests: 'limitRequests',
    tokens: 'limitTokens',
    seconds: 'limitTime',
    approval: 'agentApproval',
    research: 'agentResearch',
    repo: 'agentRepo',
    memory: 'agentMemoryUse',
    reuse: 'agentReuse',
  };
  for (const [k, id] of Object.entries(fields)) {
    const input = $(id);
    if (input.type === 'checkbox') input.checked = p[k] === true;
    else input.value = p[k];
  }
  $('agentOptions').disabled = !owner;
  $('agentDefaultsHint').textContent = owner
    ? 'Настройки для новых задач этого аккаунта в этом браузере.'
    : 'Войдите, чтобы настроить агента.';
  const refresh = () => {
    const custom = $('agentProfile').value === 'custom';
    $('agentCustom').hidden = !custom;
    $('agentCustom')
      .querySelectorAll('input')
      .forEach((n) => (n.disabled = !custom));
    $('agentPolicyHint').textContent = explanations[$('agentApproval').value];
    $('agentSettingsMessage').textContent = '';
  };
  $('agentDefaults').oninput = refresh;
  refresh();
  $('agentDefaults').onsubmit = (e) => {
    e.preventDefault();
    if (!owner || owner !== getOwner()) return;
    const updated = {};
    for (const [k, id] of Object.entries(fields)) {
      const input = $(id);
      updated[k] = input.type === 'checkbox' ? input.checked : input.value.trim();
    }
    try {
      taskOptions(updated);
      saveScoped(owner, key, updated);
      $('agentSettingsMessage').textContent = 'Настройки сохранены.';
    } catch (error) {
      $('agentSettingsMessage').textContent = error.message || 'Не удалось сохранить настройки.';
    }
  };
}
