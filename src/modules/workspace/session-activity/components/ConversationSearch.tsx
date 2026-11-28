import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Input } from '@/components/ui/input';
import type { SessionActivityDetail } from '../contracts';

function compactWhitespace(value: string): string {
  let text = '';
  let insertSpace = false;
  for (const character of value.trim()) {
    if (!character.trim()) {
      insertSpace = true;
      continue;
    }
    text += insertSpace ? ` ${character}` : character;
    insertSpace = false;
  }
  return text;
}

function matchingExcerpt(value: string, query: string): string | null {
  const text = compactWhitespace(value);
  const match = text.toLowerCase().indexOf(query);
  if (match < 0) {
    return null;
  }
  const width = 200;
  const lead = Math.max(24, Math.floor((width - query.length) / 2));
  const start = Math.min(Math.max(0, match - lead), Math.max(0, text.length - width));
  const end = start + width;
  return `${start > 0 ? '…' : ''}${text.slice(start, end)}${end < text.length ? '…' : ''}`;
}

export function ConversationSearch({
  turns,
  number,
  openTurn,
}: {
  turns: SessionActivityDetail['turns'];
  number: Intl.NumberFormat;
  openTurn: (turnNumber: number) => void;
}) {
  const { t } = useTranslation();
  const [search, setSearch] = useState('');
  const query = compactWhitespace(search).toLowerCase();
  const matches = query
    ? turns.flatMap(({ number: turnNumber, prompt, response }) => {
        const snippet =
          (prompt && matchingExcerpt(prompt, query)) ||
          (response && matchingExcerpt(response, query));
        return snippet ? [{ turnNumber, snippet }] : [];
      })
    : [];

  return (
    <div className="border-border mb-4 space-y-2 border-b pb-3">
      <Input
        type="search"
        maxLength={160}
        aria-label={t('session-activity.search-conversation')}
        placeholder={t('session-activity.search-conversation')}
        value={search}
        onChange={(event) => setSearch(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === 'Enter' && !event.nativeEvent.isComposing && matches[0]) {
            openTurn(matches[0].turnNumber);
          }
        }}
      />
      {query && matches.length === 0 && (
        <p role="status" className="text-muted-foreground text-sm">
          {t('session-activity.no-conversation-matches')}
        </p>
      )}
      {matches.length > 0 && (
        <ul className="divide-border max-h-56 divide-y overflow-auto">
          {matches.map(({ turnNumber, snippet }) => (
            <li key={turnNumber}>
              <button
                type="button"
                className="hover:bg-muted focus-visible:outline-ring flex w-full items-baseline gap-x-3 rounded px-2 py-2 text-start text-sm focus-visible:outline-2 focus-visible:-outline-offset-2"
                onClick={() => openTurn(turnNumber)}
              >
                <span className="text-muted-foreground shrink-0 text-xs font-medium">
                  {t('session-activity.turn', { number: number.format(turnNumber) })}
                </span>
                <span className="min-w-0 truncate">{snippet}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
