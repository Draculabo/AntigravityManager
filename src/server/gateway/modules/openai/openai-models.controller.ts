import { Controller, Get, Inject, Param, Res, UseGuards } from '@nestjs/common';
import type { FastifyReply } from 'fastify';

import { ProxyGuard } from '../../guards/proxy.guard';
import { OpenAIOperations } from './openai-operations.service';

@Controller()
@UseGuards(ProxyGuard)
export class OpenAIModelsController {
  public constructor(@Inject(OpenAIOperations) private readonly operations: OpenAIOperations) {}

  @Get(['v1/models', 'v1/responses/models', 'responses/models'])
  public listModels(@Res() res: FastifyReply): void {
    this.operations.listModels(res);
  }

  @Get([
    'v1/models/:model',
    'v1/model/:model',
    'v1/responses/models/:model',
    'responses/models/:model',
  ])
  public retrieveModel(@Param('model') model: string, @Res() res: FastifyReply): void {
    this.operations.retrieveModel(model, res);
  }
}
