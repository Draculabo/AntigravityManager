const requestOpening = '<USER_REQUEST>';
const requestClosing = '</USER_REQUEST>';
const modelSelectionPrefix = 'The user changed setting `Model Selection` from ';

export function readUserRequest(
  content: string,
  source: 'message' | 'title-prefix',
): string | null {
  const text = content.trim();
  const opening = text.indexOf(requestOpening);
  if (opening !== -1 && (source === 'message' || opening === 0)) {
    const start = opening + requestOpening.length;
    const end = text.indexOf(requestClosing, start);
    if (end !== -1) {
      return text.slice(start, end).trim() || null;
    }
    if (source === 'title-prefix') {
      return text.slice(start).trim() || null;
    }
  }
  if (source === 'title-prefix' && text.endsWith(requestClosing)) {
    return text.slice(0, -requestClosing.length).trim() || null;
  }
  return text || null;
}

export function readModelSelectionNotice(content: string | null): string | null {
  if (!content) {
    return null;
  }
  const requestEnd = content.lastIndexOf(requestClosing);
  const metadataTag = '<ADDITIONAL_METADATA>';
  const metadataStart = content.indexOf(metadataTag, requestEnd);
  if (requestEnd < 0 || metadataStart <= requestEnd) {
    return null;
  }
  const start = metadataStart + metadataTag.length;
  const end = content.indexOf('</ADDITIONAL_METADATA>', start);
  if (end < 0) {
    return null;
  }
  for (const line of content.slice(start, end).split('\n')) {
    const notice = line.trim();
    if (!notice.startsWith(modelSelectionPrefix) || !notice.endsWith('.')) {
      continue;
    }
    const separator = notice.indexOf(' to ', modelSelectionPrefix.length);
    if (separator >= 0) {
      return notice.slice(separator + ' to '.length, -1).trim() || null;
    }
  }
  return null;
}
