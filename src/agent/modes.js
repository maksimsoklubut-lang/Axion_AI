export function modeFor(choice, text, owner, canThink) {
  if (!owner) return 'chat';
  if (choice === 'think') return canThink ? 'think' : 'chat';
  if (choice !== 'auto') return choice;
  const artifact =
    /\.(?:csv|json|zip|md|txt)\b|(?:создай|сохрани|собери|подготовь|create|save|build).{0,55}(?:файл|архив|отчёт|отчет|file|archive|report)/iu.test(
      text,
    );
  if (artifact) return 'agent';
  return canThink && /докажи|обоснуй|сравни|пошагов|prove|reason|analy[sz]e/iu.test(text)
    ? 'think'
    : 'chat';
}
