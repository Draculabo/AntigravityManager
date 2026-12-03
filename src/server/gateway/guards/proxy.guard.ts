import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  Logger,
  UnauthorizedException,
} from '@nestjs/common';
import type { FastifyReply } from 'fastify';
import type { IncomingMessage } from 'node:http';
import { getServerConfig } from '../../server-config';
import { extractApiKeyToken } from './api-key-auth.util';
import { hasConfiguredApiKey } from '@/shared/security/api-key';
import { openCodeCredentialService } from '../../../modules/proxy-gateway/opencode-sync/opencode-credentials';
import { buildAuthErrorBody, resolveAuthErrorSurface } from '../common/auth-error-envelope';
import { evaluateClientAddress, resolveClientAddress } from '@/shared/network/client-address';
import {
  isGatewayUserTokenSecret,
  type GatewayUserTokenPolicy,
} from '@/modules/proxy-gateway/user-tokens/gateway-user-token.store';
import {
  authorizeGatewayUserToken,
  bindGatewayUserTokenId,
  bindGatewayUserTokenRequest,
  createGatewayUserTokenRequest,
  finishGatewayUserTokenRequest,
  GatewayUserTokenAdmissionError,
  gatewayUserTokensRequireAuthentication,
  type GatewayUserTokenEntry,
} from './gateway-user-token-policy';

interface ProxyRequest extends GatewayUserTokenEntry {
  ip: string;
  body?: unknown;
}

@Injectable()
export class ProxyGuard implements CanActivate {
  private readonly logger = new Logger(ProxyGuard.name);

  canActivate(context: ExecutionContext): boolean {
    const http = context.switchToHttp();
    const request = http.getRequest<ProxyRequest>();
    const token = this.resolveAccess(request);
    if (!token) {
      return true;
    }
    bindGatewayUserTokenId(request, token.id);
    const reply = http.getResponse<FastifyReply>();
    try {
      const state = createGatewayUserTokenRequest(token, request, request.body);
      bindGatewayUserTokenRequest(request, state);
      reply.raw.once('finish', () =>
        finishGatewayUserTokenRequest(state, reply.raw.statusCode >= 400),
      );
      reply.raw.once('close', () =>
        finishGatewayUserTokenRequest(
          state,
          !reply.raw.writableFinished || reply.raw.statusCode >= 400,
        ),
      );
    } catch (error) {
      if (error instanceof GatewayUserTokenAdmissionError && error.retryAfterSeconds !== null) {
        reply.header('Retry-After', error.retryAfterSeconds);
      }
      throw error;
    }

    return true;
  }

  /** Shared with compressed-body admission, which runs before Nest guards. */
  authorizeRequest(request: ProxyRequest): true {
    this.resolveAccess(request);
    return true;
  }

  authorizeWebSocket(request: IncomingMessage): GatewayUserTokenPolicy | null {
    return this.resolveAccess(
      {
        headers: request.headers,
        ip: request.socket.remoteAddress ?? '',
        method: 'POST',
        url: request.url,
      },
      false,
    );
  }

  private resolveAccess(
    request: ProxyRequest,
    allowOpenCode = true,
  ): GatewayUserTokenPolicy | null {
    const config = getServerConfig();
    let clientAddress: string | null = null;
    if (config) {
      const decision = evaluateClientAddress(request.ip, request.headers, config.network);
      if (!decision.allowed) {
        throw new ForbiddenException('Request source is not allowed');
      }
      clientAddress = decision.clientAddress;
    }

    const apiKey = config?.api_key;

    const clientToken = extractApiKeyToken(request.headers);
    if (hasConfiguredApiKey(apiKey) && clientToken === apiKey) {
      return null;
    }
    if (clientToken && isGatewayUserTokenSecret(clientToken)) {
      clientAddress ??= resolveClientAddress(request.ip, request.headers);
      if (!clientAddress) {
        throw new ForbiddenException('Request source is not allowed');
      }
      return authorizeGatewayUserToken(clientToken, clientAddress, request);
    }

    // The OpenCode credential is accepted only by this model-proxy guard.
    // AdminGuard intentionally knows nothing about it, so revocation and scope stay independent.
    // OpenCode is optional: a keyring failure must not block the configured proxy API key.
    if (allowOpenCode) {
      try {
        if (openCodeCredentialService.matches(clientToken)) {
          return null;
        }
      } catch (error) {
        this.logger.warn(
          `OpenCode credential check failed; continuing with proxy API key auth (${request.ip})`,
          error instanceof Error ? error.stack : undefined,
        );
      }
    }

    if (!hasConfiguredApiKey(apiKey) && !gatewayUserTokensRequireAuthentication()) {
      return null;
    }

    this.logger.warn(`Rejected unauthorized request from ${request.ip}`);

    const surface = resolveAuthErrorSurface(request);
    throw new UnauthorizedException(buildAuthErrorBody(surface, 'API key validation failed'));
  }
}
