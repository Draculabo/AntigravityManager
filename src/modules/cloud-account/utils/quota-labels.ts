/** Keep mixed letter/digit identifiers like 3p and 7d intact when reading legacy labels. */
export function quotaTokens(label: string): string[] {
  const tokens: string[] = [];
  let token = '';
  for (const character of label.toLowerCase()) {
    if ((character >= 'a' && character <= 'z') || (character >= '0' && character <= '9')) {
      token += character;
    } else if (token) {
      tokens.push(token);
      token = '';
    }
  }
  if (token) {
    tokens.push(token);
  }
  return tokens;
}
