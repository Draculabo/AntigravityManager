import { ORPCError, os } from '@orpc/server';
import {
  GatewayUserTokenOwnerError,
  type GatewayUserTokenOperations,
} from './gateway-user-token-owner.service';
import {
  gatewayUserTokenErrorDataSchema,
  gatewayUserTokenFilterOptionsSchema,
  gatewayUserTokenFilterQuerySchema,
  gatewayUserTokenListInputSchema,
  gatewayUserTokenPageSchema,
  gatewayUserTokenRotateInputSchema,
  gatewayUserTokenUpdateInputSchema,
} from './gateway-user-token-owner.schema';
import {
  gatewayUserTokenSettingsSchema,
  gatewayUserTokenSummarySchema,
  issuedGatewayUserTokenSchema,
} from './gateway-user-token.schema';

async function runOperation<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (error) {
    const remote =
      error instanceof ORPCError ? gatewayUserTokenErrorDataSchema.safeParse(error.data) : null;
    const gatewayUserTokenCode =
      error instanceof GatewayUserTokenOwnerError
        ? error.code
        : remote?.success
          ? remote.data.gatewayUserTokenCode
          : 'operation-failed';
    throw new ORPCError('SERVICE_UNAVAILABLE', {
      message: 'Unable to manage gateway user tokens.',
      data: { gatewayUserTokenCode },
    });
  }
}

export function createGatewayUserTokenRouter(owner: GatewayUserTokenOperations) {
  return os.router({
    list: os
      .input(gatewayUserTokenListInputSchema)
      .output(gatewayUserTokenPageSchema)
      .handler(({ input }) => runOperation(() => owner.list(input))),
    filterOptions: os
      .input(gatewayUserTokenFilterQuerySchema)
      .output(gatewayUserTokenFilterOptionsSchema)
      .handler(({ input }) => runOperation(() => owner.filterOptions(input))),
    create: os
      .input(gatewayUserTokenSettingsSchema)
      .output(issuedGatewayUserTokenSchema)
      .handler(({ input }) => runOperation(() => owner.create(input))),
    update: os
      .input(gatewayUserTokenUpdateInputSchema)
      .output(gatewayUserTokenSummarySchema)
      .handler(({ input }) => runOperation(() => owner.update(input))),
    rotate: os
      .input(gatewayUserTokenRotateInputSchema)
      .output(issuedGatewayUserTokenSchema)
      .handler(({ input }) => runOperation(() => owner.rotate(input))),
  });
}
