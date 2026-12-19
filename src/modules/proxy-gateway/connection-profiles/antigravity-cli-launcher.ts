import { z } from 'zod';
import type { ClientConfigDocument } from '../agent-tools/client-config-document';
import { ConnectionProfileError } from './connection-profiles.schema';
import { GATEWAY_USER_TOKEN_PREFIX } from '../user-tokens/gateway-user-token.schema';

const envSchema = z.strictObject({
  GEMINI_API_KEY: z.string().min(1).optional(),
  GOOGLE_GEMINI_BASE_URL: z.url().optional(),
  AGM_AGY_MODEL: z.string().min(1).optional(),
});
const prefix = 'const gateway = ';

function renderLauncher(environment: z.infer<typeof envSchema>): string {
  if (!environment.GEMINI_API_KEY || !environment.GOOGLE_GEMINI_BASE_URL) {
    if (
      environment.GEMINI_API_KEY ||
      environment.GOOGLE_GEMINI_BASE_URL ||
      environment.AGM_AGY_MODEL
    ) {
      throw new ConnectionProfileError('invalid-config');
    }
    return '';
  }

  const start = environment.GEMINI_API_KEY.startsWith(GATEWAY_USER_TOKEN_PREFIX)
    ? boundStart
    : environment.AGM_AGY_MODEL === undefined
      ? legacyStart
      : modelStart;
  return `${prefix}${JSON.stringify(environment)};\n${start}${String.raw`child.on('error', (error) => {
  console.error(error.message);
  process.exitCode = 1;
});
child.on('exit', (code) => {
  process.exitCode = code ?? 1;
});
`}`;
}

const legacyStart = String.raw`const { spawn } = require('node:child_process');
const child = spawn('agy', process.argv.slice(2), {
  stdio: 'inherit',
  env: { ...process.env, ...gateway },
});
`;

const modelStart = String.raw`const { spawn } = require('node:child_process');
const { AGM_AGY_MODEL: model, ...environment } = gateway;
const args = process.argv.slice(2);
const flags = args.indexOf('--');
const options = flags === -1 ? args : args.slice(0, flags);
if (!options.some((arg) => arg === '--model' || arg.startsWith('--model='))) {
  args.unshift('--model', model);
}
const child = spawn('agy', args, {
  stdio: 'inherit',
  env: { ...process.env, ...environment },
});
`;

const boundFileStart = String.raw`const { spawn } = require('node:child_process');
const { join } = require('node:path');
const { AGM_AGY_MODEL: model, ...environment } = gateway;
const args = process.argv.slice(2);
const flags = args.indexOf('--');
const options = flags === -1 ? args : args.slice(0, flags);
if (!model || options.some((arg) => /^(?:(?:--?(?:model|settings))(?:=|$)|-m)/.test(arg))) {
  throw new Error('This Antigravity CLI connection requires its managed model and settings.');
}
const child = spawn('agy', ['--settings', join(__dirname, 'settings.json'), '--model', model, ...args], {
  stdio: 'inherit',
  env: { ...process.env, ...environment },
});
`;

const boundStart = String.raw`const { spawn } = require('node:child_process');
const { AGM_AGY_MODEL: model, ...environment } = gateway;
const args = process.argv.slice(2);
const flags = args.indexOf('--');
const options = flags === -1 ? args : args.slice(0, flags);
const resource = model?.match(/^agm-[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}-(.+)$/i)?.[1];
if (!resource || options.some((arg) => /^(?:(?:--?(?:model|settings))(?:=|$)|-m)/.test(arg))) {
  throw new Error('This Antigravity CLI connection requires its managed model and settings.');
}
const settings = JSON.stringify({
  modelProvider: 'gemini',
  security: { auth: { selectedType: 'gemini-api-key' } },
  customModelsConfig: {
    customModels: {
      [model]: {
        modelName: 'gemini-api://models/' + resource,
        label: 'Antigravity Manager: ' + resource,
        toolFormatterType: 'TOOL_FORMATTER_TYPE_NONE',
      },
    },
  },
});
const child = spawn('agy', ['--settings', settings, '--model', model, ...args], {
  stdio: 'inherit',
  env: { ...process.env, ...environment },
});
`;

export function antigravityCliLauncherDocument(source: string | null): ClientConfigDocument {
  let environment: z.infer<typeof envSchema> = {};
  if (source) {
    const declaration = source.split('\n', 1)[0];
    if (!declaration.startsWith(prefix) || !declaration.endsWith(';')) {
      throw new ConnectionProfileError('invalid-config');
    }
    environment = envSchema.parse(JSON.parse(declaration.slice(prefix.length, -1)));
    const current = renderLauncher(environment);
    const oldModelLauncher = environment.AGM_AGY_MODEL && current.replace(boundStart, modelStart);
    const oldFileLauncher = current.replace(boundStart, boundFileStart);
    if (current !== source && oldModelLauncher !== source && oldFileLauncher !== source) {
      throw new ConnectionProfileError('conflict');
    }
  }
  return {
    get: ([name]) => environment[envSchema.keyof().parse(name)],
    set: ([name], value) => {
      environment = envSchema.parse({ ...environment, [name]: value });
    },
    render: () => renderLauncher(environment),
  };
}
