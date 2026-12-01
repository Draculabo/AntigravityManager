import { getGenerationTimeoutMs } from '../../common/generation-timeout-policy';
import {
  BadRequestException,
  Body,
  Controller,
  ForbiddenException,
  Get,
  HttpStatus,
  Inject,
  HttpException,
  NotFoundException,
  Param,
  Post,
  Req,
  Res,
  UseGuards,
  Optional,
} from '@nestjs/common';
import { FastifyReply, FastifyRequest } from 'fastify';
import { isEmpty } from 'lodash-es';
import { Observable } from 'rxjs';

import { ProxyGuard } from '../../guards/proxy.guard';
import {
  assertGatewayUserTokenModel,
  filterGatewayUserTokenModels,
  hasGatewayUserTokenContext,
} from '../../guards/gateway-user-token-policy';
import { getPublishedModelMapping } from '@/modules/config/model-aliases';
import { FilesService } from '@/server/gateway/modules/files/files.service';
import {
  expandFileReferences,
  FileReferenceError,
} from '@/server/gateway/modules/files/file-reference-expander';
import { BatchService } from '../batch/batch.service';
import { respondGeminiBatchGenerateContent } from '../batch/gemini-batch-submit';
import { GeminiService } from './gemini.service';
import { readGeminiGenerateRequest } from './gemini-generate-request';
import { InvalidCountTokensRequestError } from './gemini-count-tokens';
import { GeminiRequest, GeminiResponse } from '../../common/interfaces/request-interfaces';
import { getServerConfig } from '../../../server-config';
import {
  getAllDynamicModels,
  getPublicModelDisplayName,
} from '../../../../modules/proxy-gateway/antigravity/model-catalog';
import {
  type ModelDiscoveryMetadata,
  tryResolveModelDiscoveryMetadata,
} from '../../shared/services/model-discovery-metadata';
import { readModelDetailAvailability } from '../../shared/services/model-detail-availability';
import { AccountLeaseService } from '../account-lease/account-lease.service';
import { resolveUpstreamErrorHttpStatus } from '../../common/upstream-error-http-status';
import { publicProxyErrorMessage } from '../../common/public-error-message';
import { publicGoogleErrorDetails } from '../../common/upstream-error-codec';
import { UpstreamRequestError } from '../../common/exceptions/upstream-request.exception';
import {
  applyProxyRetryAfterHeader,
  createProxyRequestAbortScope,
} from '../../common/base-proxy.controller';
import { formatCountTokensReason } from '../../common/base-proxy.service';
import { setProxyResponseTimingHeaders } from '../../common/proxy-response-timing';
import { GenerationDeadlineScope } from '../../common/generation-deadline';
import { awaitRequestOperation } from '../../common/request-cancellation';
import { writeProxySseResponse } from '../../common/proxy-sse-response';
import { GenerationDeadlineExceededError } from '../../common/exceptions/generation-deadline.exception';

type GeminiModelMetadata = {
  name: string;
  displayName: string;
  description: string;
  inputTokenLimit: number;
  outputTokenLimit: number;
  maxTokens: number;
  maxOutputTokens: number;
  supports_images?: boolean;
  supports_thinking?: boolean;
  capability_source?: 'provider-catalog';
  supportedGenerationMethods: string[];
  temperature: number;
  topK: number;
  topP: number;
  version: string;
};

@Controller('v1beta')
@UseGuards(ProxyGuard)
export class GeminiController {
  constructor(
    @Inject(GeminiService) private readonly proxyService: GeminiService,
    @Optional()
    @Inject(AccountLeaseService)
    private readonly accountLeaseService?: AccountLeaseService,
    @Optional() @Inject(FilesService) private readonly files?: FilesService,
    @Optional() @Inject(BatchService) private readonly batches?: BatchService,
  ) {}

  @Get('models')
  listModels() {
    const models = this.buildGeminiModelList();
    return {
      models,
    };
  }

  @Get('models/:model')
  async getModel(@Param('model') model: string) {
    const id = model.replace(/^models\//u, '');
    const { config, mapping, physicalIds, onlyRawQuotaModels } = this.readGeminiModelDirectory();
    const listed = getAllDynamicModels(mapping, physicalIds, onlyRawQuotaModels);
    const known =
      onlyRawQuotaModels || physicalIds.size === 0
        ? listed
        : [...new Set([...listed, ...getAllDynamicModels(mapping)])];
    const visible = filterGatewayUserTokenModels(known, (candidate) => candidate);
    const exact = visible.find((candidate) => candidate === id);
    const folded = exact
      ? []
      : visible.filter((candidate) => candidate.toLowerCase() === id.toLowerCase());
    const matched = exact ?? (folded.length === 1 ? folded[0] : undefined);
    const notFound = `Model 'models/${id}' was not found`;
    if (!matched) {
      throw new NotFoundException(notFound);
    }

    const availability = readModelDetailAvailability(matched, this.accountLeaseService);
    if (availability === 'quota-exhausted') {
      throw new HttpException(
        {
          error: {
            code: HttpStatus.BAD_GATEWAY,
            status: 'UPSTREAM_ERROR',
            message: `No accounts with remaining quota for model '${matched}'.`,
            gateway_error: { error_code: 'no_quota_accounts' },
          },
        },
        HttpStatus.BAD_GATEWAY,
      );
    }
    if (
      availability === 'no-accounts' &&
      (await this.accountLeaseService?.hasModelDirectoryEvidence())
    ) {
      throw new HttpException(
        {
          error: {
            code: HttpStatus.SERVICE_UNAVAILABLE,
            status: 'UNAVAILABLE',
            message: `No available accounts for model '${matched}'.`,
            gateway_error: { error_code: 'no_available_accounts' },
          },
        },
        HttpStatus.SERVICE_UNAVAILABLE,
      );
    }
    const metadata = tryResolveModelDiscoveryMetadata(
      matched,
      this.accountLeaseService,
      config,
      physicalIds.has(matched),
    );
    if (!metadata) {
      throw new NotFoundException(notFound);
    }
    return this.toGeminiModelMetadata(matched, metadata);
  }

  @Post('models/:modelAction')
  async modelAction(
    @Param('modelAction') modelAction: string,
    @Body() body: GeminiRequest,
    @Res() res: FastifyReply,
    @Req() req?: FastifyRequest,
  ) {
    const parsed = this.parseModelActionToken(modelAction);
    if (!parsed) {
      res.status(HttpStatus.BAD_REQUEST).send({
        error: {
          code: HttpStatus.BAD_REQUEST,
          message: 'Model action format is invalid',
          status: 'INVALID_ARGUMENT',
        },
      });
      return;
    }

    await this.handleModelActionDispatch(parsed.model, parsed.action, body, res, req);
  }

  @Post('models/:model/countTokens')
  async countTokens(
    @Param('model') model: string,
    @Body() body: GeminiRequest,
    @Res() res: FastifyReply,
    @Req() req?: FastifyRequest,
  ) {
    await this.handleModelActionDispatch(`models/${model}`, 'countTokens', body, res, req);
  }

  private async handleModelActionDispatch(
    model: string,
    action: string,
    body: GeminiRequest,
    res: FastifyReply,
    req?: FastifyRequest,
  ): Promise<void> {
    const abortScope = createProxyRequestAbortScope(req, res);
    const isGeneration = action === 'generateContent' || action === 'streamGenerateContent';
    const deadline = isGeneration
      ? new GenerationDeadlineScope(getGenerationTimeoutMs(), abortScope.signal)
      : undefined;
    const signal = deadline?.signal ?? abortScope.signal;
    try {
      if (action === 'batchGenerateContent' && hasGatewayUserTokenContext()) {
        throw new ForbiddenException('This operation is unavailable to gateway user tokens');
      }
      assertGatewayUserTokenModel(model.replace(/^models\//u, ''));
      let request: GeminiRequest;
      try {
        const input = isGeneration ? readGeminiGenerateRequest(body) : body;
        // Handles become inline bytes before anything else reads the request:
        // the upstream transport has no file plane to forward a `fileUri` to.
        request = await awaitRequestOperation(
          expandFileReferences(input, 'gemini', this.files),
          signal,
        );
      } catch (error) {
        if (error instanceof FileReferenceError) {
          res.status(error.httpStatus).send({
            error: {
              code: error.httpStatus,
              message: publicProxyErrorMessage(error.message),
              status: error.httpStatus === 404 ? 'NOT_FOUND' : 'INVALID_ARGUMENT',
            },
          });
          return;
        }
        throw error;
      }

      if (action === 'countTokens') {
        const result = await this.proxyService.handleGeminiCountTokensWithSource(
          model,
          request,
          signal,
        );
        res.header('X-AGM-Count-Tokens-Source', result.source);
        if (result.reason) {
          res.header('X-AGM-Count-Tokens-Reason', formatCountTokensReason(result.reason));
        }
        res.status(HttpStatus.OK).send({ totalTokens: result.totalTokens });
        return;
      }

      if (action === 'streamGenerateContent') {
        const stream = await this.proxyService.handleGeminiStreamGenerateContent(
          model,
          request,
          signal,
          { headers: req?.headers ?? {}, url: req?.url },
        );
        if (stream instanceof Observable) {
          writeProxySseResponse(res, deadline ? deadline.retainObservable(stream) : stream, {
            includeTiming: true,
            disableProxyBuffering: true,
            request: req,
            formatUnstartedError: (error) => {
              if (error instanceof GenerationDeadlineExceededError) {
                const status = HttpStatus.GATEWAY_TIMEOUT;
                return { status, body: this.buildErrorResponse(status, error) };
              }
              return undefined;
            },
          });
          return;
        }
      }

      if (action === 'generateContent') {
        const result = await this.proxyService.handleGeminiGenerateContent(
          model,
          request,
          'generate-content',
          signal,
          'gemini',
          { headers: req?.headers ?? {}, url: req?.url },
        );
        setProxyResponseTimingHeaders(res, req);
        res.status(HttpStatus.OK).send(this.buildNormalizedGeminiGenerateResponse(result));
        return;
      }

      if (action === 'batchGenerateContent') {
        await respondGeminiBatchGenerateContent(this.batches, model, request, res);
        return;
      }

      res.status(HttpStatus.BAD_REQUEST).send({
        error: {
          code: HttpStatus.BAD_REQUEST,
          message: publicProxyErrorMessage(`Unsupported model action: ${action}`),
          status: 'INVALID_ARGUMENT',
        },
      });
    } catch (error) {
      if (error instanceof InvalidCountTokensRequestError || error instanceof BadRequestException) {
        res.status(HttpStatus.BAD_REQUEST).send({
          error: {
            code: HttpStatus.BAD_REQUEST,
            message: publicProxyErrorMessage(error.message),
            status: 'INVALID_ARGUMENT',
          },
        });
        return;
      }

      const status =
        error instanceof HttpException
          ? (error.getStatus() as HttpStatus)
          : (resolveUpstreamErrorHttpStatus(error) ?? HttpStatus.INTERNAL_SERVER_ERROR);
      applyProxyRetryAfterHeader(res, error);
      res.status(status).send(this.buildErrorResponse(status, error));
    } finally {
      abortScope.dispose();
      if (deadline && (!deadline.retained || deadline.signal.aborted)) {
        deadline.dispose();
      }
    }
  }

  private buildErrorResponse(status: HttpStatus, error: unknown) {
    const message = error instanceof Error ? error.message : 'Internal Server Error';
    const details =
      error instanceof UpstreamRequestError ? publicGoogleErrorDetails(error.details) : undefined;
    return {
      error: {
        code: status,
        message: publicProxyErrorMessage(message),
        status:
          (error instanceof UpstreamRequestError ? error.upstreamStatus : undefined) ??
          this.resolveGeminiErrorStatus(status),
        ...(details ? { details } : {}),
      },
    };
  }

  private resolveGeminiErrorStatus(status: HttpStatus): string {
    switch (status) {
      case HttpStatus.BAD_REQUEST:
        return 'INVALID_ARGUMENT';
      case HttpStatus.UNAUTHORIZED:
        return 'UNAUTHENTICATED';
      case HttpStatus.FORBIDDEN:
        return 'PERMISSION_DENIED';
      case HttpStatus.NOT_FOUND:
        return 'NOT_FOUND';
      case HttpStatus.REQUEST_TIMEOUT:
      case HttpStatus.GATEWAY_TIMEOUT:
        return 'DEADLINE_EXCEEDED';
      case HttpStatus.CONFLICT:
        return 'ABORTED';
      case HttpStatus.PRECONDITION_FAILED:
        return 'FAILED_PRECONDITION';
      case HttpStatus.REQUESTED_RANGE_NOT_SATISFIABLE:
        return 'OUT_OF_RANGE';
      case HttpStatus.TOO_MANY_REQUESTS:
        return 'RESOURCE_EXHAUSTED';
      case HttpStatus.NOT_IMPLEMENTED:
        return 'UNIMPLEMENTED';
      case HttpStatus.SERVICE_UNAVAILABLE:
        return 'UNAVAILABLE';
      default:
        return 'INTERNAL';
    }
  }

  private parseModelActionToken(modelAction: string): {
    model: string;
    action: string;
  } | null {
    const colonIndex = modelAction.lastIndexOf(':');
    const model = (colonIndex === -1 ? modelAction : modelAction.slice(0, colonIndex)).trim();
    const action = colonIndex === -1 ? 'generateContent' : modelAction.slice(colonIndex + 1).trim();
    if (!model || !action) {
      return null;
    }

    const prefixedModel = model.startsWith('models/') ? model : `models/${model}`;
    return {
      model: prefixedModel,
      action,
    };
  }

  private readGeminiModelDirectory() {
    const config = getServerConfig();
    const onlyRawQuotaModels = config?.only_raw_quota_models ?? false;
    const collectedModelIds = onlyRawQuotaModels
      ? this.accountLeaseService?.getAllRawQuotaModels()
      : this.accountLeaseService?.getAllCollectedModels();
    const physicalIds = new Set(collectedModelIds);
    const mapping = getPublishedModelMapping(config);
    return { config, mapping, physicalIds, onlyRawQuotaModels };
  }

  private buildGeminiModelList(): GeminiModelMetadata[] {
    const { config, mapping, physicalIds, onlyRawQuotaModels } = this.readGeminiModelDirectory();
    const dynamicModelIds = getAllDynamicModels(mapping, physicalIds, onlyRawQuotaModels);

    return filterGatewayUserTokenModels(dynamicModelIds, (id) => id).flatMap((id) => {
      const metadata = tryResolveModelDiscoveryMetadata(
        id,
        this.accountLeaseService,
        config,
        physicalIds.has(id),
      );
      return metadata ? [this.toGeminiModelMetadata(id, metadata)] : [];
    });
  }

  private toGeminiModelMetadata(id: string, limits: ModelDiscoveryMetadata): GeminiModelMetadata {
    return {
      name: `models/${id}`,
      displayName: limits.capabilities.display_name ?? getPublicModelDisplayName(id) ?? id,
      description: '',
      inputTokenLimit: limits.context,
      outputTokenLimit: limits.output,
      maxTokens: limits.context,
      maxOutputTokens: limits.output,
      ...(limits.capabilities.supports_images !== undefined
        ? { supports_images: limits.capabilities.supports_images }
        : {}),
      ...(limits.capabilities.supports_thinking !== undefined
        ? { supports_thinking: limits.capabilities.supports_thinking }
        : {}),
      ...(Object.keys(limits.capabilities).length
        ? { capability_source: 'provider-catalog' as const }
        : {}),
      supportedGenerationMethods: ['generateContent', 'countTokens'],
      temperature: 1,
      topK: 64,
      topP: 0.95,
      version: '001',
    };
  }

  private buildNormalizedGeminiGenerateResponse(response: GeminiResponse): GeminiResponse {
    const candidates = (response.candidates ?? []).slice(0, 1).map((candidate) => ({
      content: candidate.content,
      finishReason: candidate.finishReason,
      index: 0,
    }));

    const normalized: GeminiResponse = {
      candidates,
      promptFeedback: response.promptFeedback,
    };

    if (response.usageMetadata) {
      const usageMetadata = this.normalizeGeminiUsageMetadata(response.usageMetadata);
      if (!isEmpty(usageMetadata)) {
        normalized.usageMetadata = usageMetadata;
      }
    }

    return normalized;
  }

  private normalizeGeminiUsageMetadata(
    usageMetadata: GeminiResponse['usageMetadata'],
  ): NonNullable<GeminiResponse['usageMetadata']> {
    const normalized: NonNullable<GeminiResponse['usageMetadata']> = {};
    if (usageMetadata?.promptTokenCount !== undefined) {
      normalized.promptTokenCount = usageMetadata.promptTokenCount;
    }
    if (usageMetadata?.candidatesTokenCount !== undefined) {
      normalized.candidatesTokenCount = usageMetadata.candidatesTokenCount;
    }
    if (usageMetadata?.totalTokenCount !== undefined) {
      normalized.totalTokenCount = usageMetadata.totalTokenCount;
    }
    if (usageMetadata?.thoughtsTokenCount !== undefined) {
      normalized.thoughtsTokenCount = usageMetadata.thoughtsTokenCount;
    }
    if (usageMetadata?.promptTokensDetails !== undefined) {
      normalized.promptTokensDetails = usageMetadata.promptTokensDetails;
    }
    if (usageMetadata?.candidatesTokensDetails !== undefined) {
      normalized.candidatesTokensDetails = usageMetadata.candidatesTokensDetails;
    }
    if (usageMetadata?.trafficType !== undefined) {
      normalized.trafficType = usageMetadata.trafficType;
    }
    return normalized;
  }
}
