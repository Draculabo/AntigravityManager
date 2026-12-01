import { getGenerationTimeoutMs } from '../../common/generation-timeout-policy';
import {
  Body,
  Controller,
  Get,
  HttpStatus,
  Inject,
  Optional,
  Param,
  Post,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import { FastifyReply, type FastifyRequest } from 'fastify';
import {
  BaseProxyController,
  createProxyRequestAbortScope,
} from '@/server/gateway/common/base-proxy.controller';
import {
  formatCountTokensReason,
  type CountTokensResult,
} from '@/server/gateway/common/base-proxy.service';
import { ProxyGuard } from '@/server/gateway/guards/proxy.guard';
import {
  assertGatewayUserTokenModel,
  filterGatewayUserTokenModels,
} from '../../guards/gateway-user-token-policy';
import { FilesService } from '@/server/gateway/modules/files/files.service';
import {
  expandFileReferences,
  FileReferenceError,
} from '@/server/gateway/modules/files/file-reference-expander';
import { AnthropicService } from './anthropic.service';
import {
  estimateSerializedAnthropicCount,
  readAnthropicCountEnvelope,
  readAnthropicMessagesEnvelope,
  readAnthropicMessagesRequest,
  readStructuredAnthropicCountRequest,
} from './anthropic-messages-request';
import { setProxyResponseTimingHeaders } from '../../common/proxy-response-timing';
import { AccountLeaseService } from '@/server/gateway/modules/account-lease/account-lease.service';
import { getPublishedModelMapping } from '@/modules/config/model-aliases';
import { GenerationDeadlineScope } from '../../common/generation-deadline';
import { awaitRequestOperation } from '../../common/request-cancellation';
import { getServerConfig } from '@/server/server-config';
import {
  getAllDynamicModels,
  getPublicModelDisplayName,
} from '@/modules/proxy-gateway/antigravity/model-catalog';
import {
  modelTokenLimitFields,
  tryResolveModelDiscoveryMetadata,
} from '../../shared/services/model-discovery-metadata';
import { readModelDetailAvailability } from '../../shared/services/model-detail-availability';
import {
  CoworkCompactionControl,
  isCoworkLocalAcknowledgement,
} from '../../common/cowork-compaction-control';

@Controller('v1')
@UseGuards(ProxyGuard)
export class AnthropicController extends BaseProxyController {
  constructor(
    @Inject(AnthropicService) private readonly proxyService: AnthropicService,
    @Optional() @Inject(FilesService) private readonly files?: FilesService,
    @Optional()
    @Inject(AccountLeaseService)
    private readonly accountLeaseService?: AccountLeaseService,
  ) {
    super();
  }

  @Get('models/claude')
  listClaudeModels() {
    const data = filterGatewayUserTokenModels(this.listClaudeModelIds(), (id) => id).map((id) =>
      this.toClaudeModelMetadata(id),
    );
    return {
      data,
      first_id: data[0]?.id ?? null,
      has_more: false,
      last_id: data.at(-1)?.id ?? null,
    };
  }

  @Get('models/claude/:model')
  async retrieveClaudeModel(@Param('model') model: string, @Res() res: FastifyReply) {
    try {
      const directory = this.readClaudeModelDirectory();
      const matched = this.findClaudeModelId(model, directory);
      if (!matched) {
        this.sendClaudeModelNotFound(res, model);
        return;
      }
      const availability = readModelDetailAvailability(matched, this.accountLeaseService);
      if (availability === 'quota-exhausted') {
        res.status(HttpStatus.BAD_GATEWAY).send({
          type: 'error',
          error: {
            type: 'rate_limit_error',
            code: 'no_quota_accounts',
            message: `No accounts with remaining quota for model '${matched}'.`,
          },
        });
        return;
      }
      const metadata = tryResolveModelDiscoveryMetadata(
        matched,
        this.accountLeaseService,
        directory.config,
        directory.physicalIds.has(matched),
      );
      if (
        availability === 'no-accounts' &&
        (await this.accountLeaseService?.hasModelDirectoryEvidence())
      ) {
        res.status(HttpStatus.SERVICE_UNAVAILABLE).send({
          type: 'error',
          error: {
            type: 'api_error',
            code: 'no_available_accounts',
            message: `No available accounts for model '${matched}'.`,
          },
        });
        return;
      }
      if (!metadata) {
        this.sendClaudeModelNotFound(res, model);
        return;
      }
      res.status(HttpStatus.OK).send({
        ...this.toClaudeModelMetadata(matched),
        ...metadata.capabilities,
        ...modelTokenLimitFields(metadata.context, metadata.output),
        display_name:
          metadata.capabilities.display_name ?? getPublicModelDisplayName(matched) ?? matched,
      });
    } catch (error) {
      this.sendAnthropicErrorResponse(res, '/v1/models/claude/:model', error);
    }
  }

  private sendClaudeModelNotFound(res: FastifyReply, model: string): void {
    res.status(HttpStatus.NOT_FOUND).send({
      type: 'error',
      error: { type: 'not_found_error', message: `model: ${model}` },
    });
  }

  private toClaudeModelMetadata(id: string) {
    return {
      type: 'model' as const,
      id,
      display_name: id,
      // This is a local gateway directory; provider release dates are unknown.
      created_at: '1970-01-01T00:00:00Z',
    };
  }

  @Post('messages/count_tokens')
  async countTokens(@Body() body: unknown, @Res() res: FastifyReply) {
    try {
      const envelope = readAnthropicCountEnvelope(body);
      assertGatewayUserTokenModel(envelope.model);
      let result: CountTokensResult;
      if (typeof envelope.messages === 'string') {
        result = {
          totalTokens: estimateSerializedAnthropicCount(envelope),
          source: 'estimated',
          reason: 'anthropic-local',
        };
      } else {
        const expanded = await expandFileReferences(envelope, 'anthropic', this.files);
        const request = readStructuredAnthropicCountRequest({
          ...expanded,
          model: expanded.model ?? 'claude-sonnet-4-6',
        });
        result = await this.proxyService.handleAnthropicCountTokensWithSource(request, 'count');
      }
      res.header('X-AGM-Count-Tokens-Source', result.source);
      if (result.reason) {
        res.header('X-AGM-Count-Tokens-Reason', formatCountTokensReason(result.reason));
      }
      res.status(HttpStatus.OK).send({ input_tokens: result.totalTokens });
    } catch (error) {
      if (error instanceof FileReferenceError) {
        this.sendFileReferenceError(res, 'anthropic', error);
        return;
      }
      this.sendAnthropicErrorResponse(res, '/v1/messages/count_tokens', error);
    }
  }

  private readClaudeModelDirectory() {
    const config = getServerConfig();
    const onlyRawQuotaModels = config?.only_raw_quota_models ?? false;
    const dynamicModelIds = onlyRawQuotaModels
      ? this.accountLeaseService?.getAllRawQuotaModels()
      : this.accountLeaseService?.getAllCollectedModels();
    const physicalIds = new Set(dynamicModelIds);
    const mapping = getPublishedModelMapping(config);
    return { config, onlyRawQuotaModels, mapping, physicalIds };
  }

  private listClaudeModelIds(): string[] {
    const { config, onlyRawQuotaModels, mapping, physicalIds } = this.readClaudeModelDirectory();
    return getAllDynamicModels(mapping, physicalIds, onlyRawQuotaModels).filter(
      (id) =>
        tryResolveModelDiscoveryMetadata(
          id,
          this.accountLeaseService,
          config,
          physicalIds.has(id),
        ) !== undefined,
    );
  }

  private findClaudeModelId(
    model: string,
    directory: ReturnType<AnthropicController['readClaudeModelDirectory']>,
  ): string | undefined {
    const { mapping, physicalIds, onlyRawQuotaModels } = directory;
    const listed = getAllDynamicModels(mapping, physicalIds, onlyRawQuotaModels);
    const known =
      onlyRawQuotaModels || physicalIds.size === 0
        ? listed
        : [...new Set([...listed, ...getAllDynamicModels(mapping)])];
    const modelIds = filterGatewayUserTokenModels(known, (id) => id);
    const exact = modelIds.find((id) => id === model);
    if (exact) {
      return exact;
    }
    const folded = modelIds.filter((id) => id.toLowerCase() === model.toLowerCase());
    return folded.length === 1 ? folded[0] : undefined;
  }

  @Post('messages')
  async anthropicMessages(
    @Body() body: unknown,
    @Res() res: FastifyReply,
    @Req() req?: FastifyRequest,
  ) {
    const abortScope = createProxyRequestAbortScope(req, res);
    const deadline = new GenerationDeadlineScope(getGenerationTimeoutMs(), abortScope.signal);
    try {
      const envelope = readAnthropicMessagesEnvelope(body);
      assertGatewayUserTokenModel(envelope.model);
      const expanded = await awaitRequestOperation(
        expandFileReferences(envelope, 'anthropic', this.files),
        deadline.signal,
      );
      const request = readAnthropicMessagesRequest(expanded);
      const context = { headers: req?.headers ?? {}, url: req?.url, messagesHttp: true } as const;
      const result = await awaitRequestOperation(
        this.proxyService.handleAnthropicMessages(request, context, deadline.signal),
        deadline.signal,
      );

      const acknowledgementSource = isCoworkLocalAcknowledgement(result)
        ? 'local_compaction_acknowledgement'
        : undefined;
      if (request.stream && this.isObservableLike(result)) {
        const stream = deadline.retainObservable(result);
        if (acknowledgementSource) {
          // The SSE writer hijacks Fastify and writes the raw response headers.
          res.raw.setHeader('X-AGM-Response-Source', acknowledgementSource);
        }
        this.writeSseResponse(res, stream, true);
        return;
      } else {
        if (acknowledgementSource) {
          res.header('X-AGM-Response-Source', acknowledgementSource);
        }
        setProxyResponseTimingHeaders(res, req);
        res.status(HttpStatus.OK).send(result);
      }
    } catch (error) {
      if (error instanceof FileReferenceError) {
        this.sendFileReferenceError(res, 'anthropic', error);
        return;
      }
      if (error instanceof CoworkCompactionControl && error.outcome.kind === 'trigger') {
        res.header('X-AGM-Response-Source', 'local_compaction_trigger');
        res.header('X-AGM-Compaction-Operation', error.outcome.operationId);
        res.status(HttpStatus.BAD_REQUEST).send({
          type: 'error',
          error: { type: 'invalid_request_error', message: error.message },
        });
        return;
      }
      this.sendAnthropicErrorResponse(res, '/v1/messages', error);
    } finally {
      abortScope.dispose();
      if (!deadline.retained || deadline.signal.aborted) {
        deadline.dispose();
      }
    }
  }
}
