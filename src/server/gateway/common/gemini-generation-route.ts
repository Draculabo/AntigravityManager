const MODEL_PATH = /^\/v1beta\/models\/([^/]+)\/?$/u;
const GENERATION_ACTION = /^[^/:]+(?::(?:generateContent|streamGenerateContent))?$/u;

export function isGeminiGenerationPath(path: string): boolean {
  const modelAction = MODEL_PATH.exec(path)?.[1];
  if (!modelAction) {
    return false;
  }
  try {
    return GENERATION_ACTION.test(decodeURIComponent(modelAction));
  } catch {
    return false;
  }
}
