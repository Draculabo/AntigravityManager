type OpenClawInputModality = ['text'] | ['text', 'image'];

function resolveOpenClawModelSpecs(modelId: string): {
  contextWindow: number;
  maxTokens: number;
  reasoning: boolean;
  input: OpenClawInputModality;
} {
  const model = modelId.toLowerCase();
  const isGemini = model.includes('gemini');
  const isClaude = model.includes('claude');
  const reasoning =
    model.includes('thinking') ||
    model.includes('reasoning') ||
    model.includes('claude-3-7') ||
    model.includes('claude-opus-5') ||
    model.includes('claude-sonnet-5') ||
    model.includes('gemini-2.5') ||
    model.includes('gemini-3') ||
    model.includes('gemini-4') ||
    model.startsWith('gemini-pro-orchestrator') ||
    model.includes('o1') ||
    model.includes('o3') ||
    model.includes('r1');
  const input: OpenClawInputModality = model.includes('deepseek') ? ['text'] : ['text', 'image'];

  if (isGemini) {
    const maxTokens =
      model.startsWith('gemini-4-neon') ||
      model.startsWith('gemini-4-carbon') ||
      (model.startsWith('gemini-4-hydrogen') && !model.endsWith('-sonar')) ||
      model === 'gemini-pro-orchestrator-neon' ||
      model === 'gemini-pro-orchestrator'
        ? 262_144
        : 65_536;
    return { contextWindow: 1_024_000, maxTokens, reasoning, input };
  }

  if (isClaude) {
    if (model.startsWith('claude-opus-5-5') || model.startsWith('claude-sonnet-5-5')) {
      return { contextWindow: 1_000_000, maxTokens: 128_000, reasoning: true, input };
    }
    return { contextWindow: 256_000, maxTokens: 65_536, reasoning, input };
  }

  if (model.includes('o1') || model.includes('o3') || model.includes('o4')) {
    return { contextWindow: 200_000, maxTokens: 100_000, reasoning: true, input };
  }

  if (model.includes('gpt-4') || model.includes('codex')) {
    return { contextWindow: 128_000, maxTokens: 16_384, reasoning, input };
  }

  if (model.includes('deepseek')) {
    return {
      contextWindow: 128_000,
      maxTokens: reasoning ? 65_536 : 8_192,
      reasoning,
      input,
    };
  }

  return { contextWindow: 128_000, maxTokens: 16_384, reasoning, input };
}

export function openClawProviderModels(ids: readonly string[], name = (id: string) => id) {
  return ids.map((id) => {
    return {
      id,
      name: name(id),
      ...resolveOpenClawModelSpecs(id),
    };
  });
}
