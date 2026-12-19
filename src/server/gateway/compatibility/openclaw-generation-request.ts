import type { GeminiRequest, JsonSchema } from '@/modules/proxy-gateway/antigravity/types';
import { recordPromptTransformation } from '../common/prompt-transformation-diagnostics';
import { OFFICIAL_ANTIGRAVITY_IDENTITY } from './antigravity-system-identity';
import { overlapsPromptProtection, promptProtectedRegions } from './prompt-protected-regions';

const openClawOpening =
  /^[\t ]*You are a personal assistant running inside OpenClaw\.(?=[\t ]*\r?$)/gimu;
function openClawToolSchema(schema: JsonSchema): JsonSchema {
  const { type, description, properties, required, items, enum: values, title } = schema;
  return {
    ...(type !== undefined && { type: type.toUpperCase() }),
    ...(description !== undefined && { description }),
    ...(properties !== undefined && {
      properties: Object.fromEntries(
        Object.entries(properties).map(([name, child]) => [name, openClawToolSchema(child)]),
      ),
    }),
    ...(required !== undefined && { required }),
    ...(items !== undefined && { items: openClawToolSchema(items) }),
    ...(values !== undefined && { enum: values }),
    ...(typeof title === 'string' && { title }),
  };
}

export function alignOpenClawGenerationRequest(request: GeminiRequest, toolChoice: unknown): void {
  if (request.systemInstruction) {
    const parts = request.systemInstruction.parts.map(({ text }, part) => {
      if (!/openclaw/iu.test(text)) {
        return { text };
      }
      const protectedRegions = promptProtectedRegions(text);
      return {
        text: text.replace(openClawOpening, (line, offset: number) => {
          if (overlapsPromptProtection(protectedRegions, offset, offset + line.length)) {
            return line;
          }
          recordPromptTransformation({
            kind: 'identity-normalized',
            surface: 'system',
            message: null,
            part,
          });
          return OFFICIAL_ANTIGRAVITY_IDENTITY;
        }),
      };
    });
    request.systemInstruction = { role: 'user', parts };
  }
  request.tools = request.tools?.map((tool) => {
    if (!tool.functionDeclarations) {
      return tool;
    }
    return {
      ...tool,
      functionDeclarations: tool.functionDeclarations.map((declaration) => ({
        ...declaration,
        ...(declaration.parameters && { parameters: openClawToolSchema(declaration.parameters) }),
      })),
    };
  });

  delete request.tool_config;
  const functionCallingConfig = request.toolConfig?.functionCallingConfig;
  if (toolChoice !== undefined && functionCallingConfig) {
    request.toolConfig = { functionCallingConfig };
  } else {
    delete request.toolConfig;
  }
  request.safetySettings = request.safetySettings?.filter(
    ({ category }) => category !== 'HARM_CATEGORY_CIVIC_INTEGRITY',
  );
}
