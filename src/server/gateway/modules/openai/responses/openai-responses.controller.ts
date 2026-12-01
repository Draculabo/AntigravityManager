import { Body, Controller, Inject, Post, Req, Res, UseGuards } from '@nestjs/common';
import type { FastifyReply, FastifyRequest } from 'fastify';

import { ProxyGuard } from '../../../guards/proxy.guard';
import { OpenAIOperations, type ResponsesHttpRequestBody } from '../openai-operations.service';

@Controller(['v1/responses', 'responses', 'responses/compact'])
@UseGuards(ProxyGuard)
export class OpenAIResponsesController {
  public constructor(@Inject(OpenAIOperations) private readonly operations: OpenAIOperations) {}

  @Post()
  public responses(
    @Body() body: ResponsesHttpRequestBody,
    @Res() res: FastifyReply,
    @Req() req?: FastifyRequest,
  ): Promise<void> {
    return this.operations.responses(body, res, req);
  }
}
