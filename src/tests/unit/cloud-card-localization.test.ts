import { describe, expect, it } from 'vitest';

import en from '@/localization/en';
import fr from '@/localization/fr';
import ja from '@/localization/ja';
import ru from '@/localization/ru';
import tr from '@/localization/tr';
import vi from '@/localization/vi';
import zhCn from '@/localization/zh-CN';
import ptBr from '@/localization/pt-BR';

const locales = [
  { code: 'en', card: en.cloud.card },
  { code: 'zh-CN', card: zhCn.cloud.card },
  { code: 'ja', card: ja.cloud.card },
  { code: 'ru', card: ru.cloud.card },
  { code: 'vi', card: vi.cloud.card },
  { code: 'tr', card: tr.cloud.card },
  { code: 'fr', card: fr.cloud.card },
  { code: 'pt-BR', card: ptBr.cloud.card },
];

describe('cloud account validation translations', () => {
  it.each(locales)('defines every validation status and action in $code', ({ card }) => {
    expect(card.validationOAuthReauthRequired.trim()).not.toBe('');
    expect(card.validationRequired.trim()).not.toBe('');
    for (const text of [
      card['switch-to-agy'],
      card['switch-target'],
      card.active,
      card.actions,
      card['warm-now'],
      card['warm-cost'],
      card['warm-none'],
      card['warm-error'],
      card['warm-result'],
      card.submitAppeal,
      card['clear-disabled'],
      card['clear-disabled-title'],
      card['clear-disabled-description'],
      card['clear-disabled-confirm'],
      card['clear-disabled-failed'],
    ]) {
      expect(text.trim()).not.toBe('');
    }
    expect(card.completeValidation.trim()).not.toBe('');
  });
});
