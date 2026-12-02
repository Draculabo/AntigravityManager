type DesktopStartupErrorKind =
  | 'core-unavailable'
  | 'account-data-unavailable'
  | 'already-running'
  | 'core-already-running'
  | 'core-restart-failed';

async function loadDesktopStartupTexts(language: string) {
  let resource: {
    default: {
      common: Record<
        `${DesktopStartupErrorKind}-${'title' | 'body'}` | 'cancel' | 'core-restart-button',
        string
      >;
    };
  };
  switch (language.slice(0, 2)) {
    case 'zh':
      resource = await import('@/localization/zh-CN');
      break;
    case 'fr':
      resource = await import('@/localization/fr');
      break;
    case 'ru':
      resource = await import('@/localization/ru');
      break;
    case 'tr':
      resource = await import('@/localization/tr');
      break;
    case 'pt':
      resource = await import('@/localization/pt-BR');
      break;
    case 'vi':
      resource = await import('@/localization/vi');
      break;
    case 'ja':
      resource = await import('@/localization/ja');
      break;
    default:
      resource = await import('@/localization/en');
  }
  return resource.default.common;
}

/** Only loaded on a startup failure, before a renderer translator is available. */
export async function getDesktopStartupErrorTexts(language: string, kind: DesktopStartupErrorKind) {
  const texts = await loadDesktopStartupTexts(language);
  return { title: texts[`${kind}-title`], body: texts[`${kind}-body`] };
}

export async function getDesktopCoreRestartTexts(language: string) {
  const texts = await loadDesktopStartupTexts(language);
  return {
    title: texts['core-already-running-title'],
    body: texts['core-already-running-body'],
    cancel: texts.cancel,
    restart: texts['core-restart-button'],
  };
}
