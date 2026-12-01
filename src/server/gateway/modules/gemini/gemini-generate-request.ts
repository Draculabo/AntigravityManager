import { BadRequestException } from '@nestjs/common';
import { z } from 'zod';
import type { GeminiRequest } from '../../common/interfaces/request-interfaces';

const GeminiGenerateBody = z.looseObject({
  contents: z.array(
    z.looseObject({
      role: z.string(),
      parts: z.array(z.looseObject({ text: z.string().optional() })),
    }),
  ),
});

export function unwrapGeminiGenerateRequest(body: unknown): unknown {
  return typeof body === 'object' && body !== null && 'request' in body ? body.request : body;
}

export function readGeminiGenerateRequest(body: unknown): GeminiRequest {
  const parsed = GeminiGenerateBody.safeParse(unwrapGeminiGenerateRequest(body));
  if (!parsed.success) {
    throw new BadRequestException('Expected contents with valid roles and parts.');
  }
  return parsed.data;
}
