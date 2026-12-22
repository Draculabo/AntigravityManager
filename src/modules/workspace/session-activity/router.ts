import { ORPCError, os } from '@orpc/server';
import { z } from 'zod';
import {
  NativeTrafficSnapshotSchema,
  SessionActivityAgentContextInputSchema,
  SessionActivityContextSchema,
  SessionActivityDetailSchema,
  SessionActivityListSchema,
  SessionActivityListPageInputSchema,
  SessionActivityListPageSchema,
  SessionActivityOpenInputSchema,
  SessionActivityDetailInputSchema,
  SessionActivityTimelineInputSchema,
  SessionActivityTimelineSchema,
  SessionActivityToolPreviewInputSchema,
  SessionActivityToolPreviewSchema,
} from './contracts';
import { sessionActivityService } from './service';

export function createSessionActivityRouter(service = sessionActivityService) {
  return os.router({
    nativeTraffic: os.output(NativeTrafficSnapshotSchema).handler(async () => {
      try {
        return await service.nativeTraffic();
      } catch (cause) {
        throw new ORPCError('INTERNAL_SERVER_ERROR', {
          cause,
          message: 'Unable to read local Antigravity traffic.',
        });
      }
    }),
    list: os.output(SessionActivityListSchema).handler(async () => {
      try {
        return await service.list();
      } catch (cause) {
        throw new ORPCError('INTERNAL_SERVER_ERROR', {
          cause,
          message: 'Unable to read local Antigravity activity.',
        });
      }
    }),
    listPage: os
      .input(SessionActivityListPageInputSchema)
      .output(SessionActivityListPageSchema)
      .handler(async ({ input, signal }) => {
        try {
          return await service.listPage(input, signal);
        } catch (cause) {
          throw new ORPCError('BAD_REQUEST', {
            cause,
            message: 'Unable to read the next local Antigravity activity page.',
          });
        }
      }),
    detail: os
      .input(SessionActivityDetailInputSchema)
      .output(SessionActivityDetailSchema.nullable())
      .handler(async ({ input }) => {
        try {
          const { beforeTurn, ...ref } = input;
          return await service.detail(ref, beforeTurn);
        } catch (cause) {
          throw new ORPCError('INTERNAL_SERVER_ERROR', {
            cause,
            message: 'Unable to read this local Antigravity session.',
          });
        }
      }),
    agentContext: os
      .input(SessionActivityAgentContextInputSchema)
      .output(SessionActivityContextSchema.nullable())
      .handler(async ({ input }) => {
        try {
          return await service.agentContext(input.ref, input.agentId);
        } catch (cause) {
          throw new ORPCError('INTERNAL_SERVER_ERROR', {
            cause,
            message: 'Unable to read this subagent context.',
          });
        }
      }),
    timeline: os
      .input(SessionActivityTimelineInputSchema)
      .output(SessionActivityTimelineSchema)
      .handler(async ({ input }) => {
        try {
          return await service.timeline(input.ref, input.agent, input.kind, input.after);
        } catch (cause) {
          throw new ORPCError('INTERNAL_SERVER_ERROR', {
            cause,
            message: 'Unable to read this execution timeline.',
          });
        }
      }),
    toolPreview: os
      .input(SessionActivityToolPreviewInputSchema)
      .output(SessionActivityToolPreviewSchema)
      .handler(async ({ input }) => {
        try {
          return await service.toolPreview(input.ref, input.toolId);
        } catch (cause) {
          throw new ORPCError('INTERNAL_SERVER_ERROR', {
            cause,
            message: 'Unable to read this tool output.',
          });
        }
      }),
    open: os
      .input(SessionActivityOpenInputSchema)
      .output(z.void())
      .handler(async ({ input }) => {
        try {
          const { workspaceClient, ...ref } = input;
          await service.open(ref, workspaceClient);
        } catch (cause) {
          throw new ORPCError('BAD_REQUEST', {
            cause,
            message: 'The local client could not open this session or workspace.',
          });
        }
      }),
  });
}
