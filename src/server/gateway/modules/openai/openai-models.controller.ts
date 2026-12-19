import {
  Controller,
  Get,
  Inject,
  Param,
  Req,
  Res,
  UnauthorizedException,
  UseGuards,
} from '@nestjs/common';
import {
  currentGatewayUserTokenId,
  gatewayUserTokenIdForRequest,
} from '../../guards/gateway-user-token-policy';
import { getServerConfig } from '../../../server-config';
import { hasConfiguredApiKey } from '@/shared/security/api-key';
import { extractApiKeyToken } from '../../guards/api-key-auth.util';
import type { FastifyReply, FastifyRequest } from 'fastify';

import { ProxyGuard } from '../../guards/proxy.guard';
import { OpenAIOperations } from './openai-operations.service';

@Controller()
@UseGuards(ProxyGuard)
export class OpenAIModelsController {
  public constructor(@Inject(OpenAIOperations) private readonly operations: OpenAIOperations) {}

  @Get('v1/quota')
  public quota(@Req() request: FastifyRequest, @Res() res: FastifyReply): void {
    // Local anonymous access and tool-specific credentials do not grant quota visibility.
    const tokenId = gatewayUserTokenIdForRequest(request);
    const key = getServerConfig()?.api_key;
    const authorized = tokenId
      ? tokenId === currentGatewayUserTokenId()
      : hasConfiguredApiKey(key) && extractApiKeyToken(request.headers) === key;
    if (!authorized) {
      throw new UnauthorizedException('Quota access requires a gateway credential');
    }
    res.header('Cache-Control', 'no-store');
    this.operations.quota(res);
  }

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
