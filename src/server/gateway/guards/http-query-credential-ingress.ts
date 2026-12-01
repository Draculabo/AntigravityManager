import type { FastifyInstance } from 'fastify';
import { isGeminiGenerationPath } from '../common/gemini-generation-route';
import { readQueryApiKey } from './api-key-auth.util';

const GEMINI_MODEL_DISCOVERY = /^\/v1beta\/models(?:\/[^/]+)?\/?$/u;

/** Register before audit/session hooks so every downstream owner sees the same credential. */
export function registerHttpQueryCredentialIngress(instance: FastifyInstance): void {
  instance.addHook('onRequest', (request, reply, done) => {
    const separator = request.url.indexOf('?');
    if (separator === -1) {
      done();
      return;
    }
    const path = request.url.slice(0, separator);
    const gemini = path.startsWith('/v1beta/') || path.startsWith('/upload/v1beta/');
    const responsesModels =
      request.method === 'GET' && /^\/responses\/models(?:\/[^/]+)?$/u.test(path);
    if (!gemini && !responsesModels) {
      done();
      return;
    }
    const acceptsRepeatedKeys =
      (request.method === 'GET' && GEMINI_MODEL_DISCOVERY.test(path)) ||
      (request.method === 'POST' && isGeminiGenerationPath(path));
    const credential = readQueryApiKey(
      new URLSearchParams(request.url.slice(separator + 1)),
      request.headers,
      acceptsRepeatedKeys ? 'first-nonempty' : 'reject',
    );
    if (credential.kind === 'invalid') {
      const message = 'The key query parameter must occur only once.';
      const error = gemini
        ? { code: 400, message, status: 'INVALID_ARGUMENT' }
        : { code: 'invalid_request_error', message, param: 'key', type: 'invalid_request_error' };
      reply.code(400).send({ error });
      return;
    }
    if (credential.kind === 'query') {
      request.headers[gemini ? 'x-goog-api-key' : 'x-api-key'] = credential.token;
    }
    done();
  });
}
