export function matchesModelPattern(glob: string, model: string) {
  let star = -1;
  let resume = 0;
  let index = 0;
  let cursor = 0;
  while (cursor < model.length) {
    if (glob[index] === '*') {
      star = index++;
      resume = cursor;
    } else if (glob[index] === '?' || glob[index] === model[cursor]) {
      index++;
      cursor++;
    } else if (star >= 0) {
      index = star + 1;
      cursor = ++resume;
    } else {
      return false;
    }
  }
  return /^\**$/.test(glob.slice(index));
}
