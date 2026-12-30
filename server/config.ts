import { isIPv4 } from 'node:net';
import { z } from 'zod';

const uuid = z.uuid().transform((value) => value.toLowerCase());
const scope = z.string().regex(/^[A-Za-z0-9._-]+$/);
const envValue = z.string().trim().min(1);

function isPrivateIpv4(host: string) {
  if (!isIPv4(host)) return false;
  const [first, second] = host.split('.').map(Number);
  return first === 10 || first === 192 && second === 168 || first === 172 && second >= 16 && second <= 31;
}

const storageEnvironment = z.object({
  DATABASE_PATH: envValue.optional(),
});

const entraEnvironment = z.object({
  ENTRA_TENANT_ID: uuid,
  ENTRA_AUTHORITY: z.url().optional(),
  ENTRA_OPENID_METADATA_URL: z.url().optional(),
  ENTRA_PWA_CLIENT_ID: uuid,
  ENTRA_CHAT_CLIENT_ID: uuid,
  ENTRA_CHAT_CLIENT_SECRET: z.string().min(1),
  ENTRA_CHAT_SCOPE: scope.default('Chat.Access'),
  ENTRA_MCP_CLIENT_ID: uuid,
  ENTRA_MCP_SCOPE: scope.default('KinHub.Access'),
}).refine((env) => new Set([
  env.ENTRA_PWA_CLIENT_ID, env.ENTRA_CHAT_CLIENT_ID, env.ENTRA_MCP_CLIENT_ID
]).size === 3, {
  path: ['ENTRA_CHAT_CLIENT_ID'],
  message: 'PWA, Chat API e MCP richiedono tre registrazioni distinte'
}).superRefine((env, ctx) => {
  const { ENTRA_AUTHORITY: authority, ENTRA_OPENID_METADATA_URL: metadataUrl, ENTRA_TENANT_ID: tenantId } = env;
  if (Boolean(authority) !== Boolean(metadataUrl)) {
    ctx.addIssue({
      code: 'custom',
      path: ['ENTRA_AUTHORITY'],
      message: 'Authority e metadata OpenID devono essere configurati insieme',
    });
    return;
  }
  if (!authority || !metadataUrl) return;

  const authorityUrl = new URL(authority);
  const metadata = new URL(metadataUrl);
  const allowedAuthority = authorityUrl.hostname === 'login.microsoftonline.com' ||
    authorityUrl.hostname.endsWith('.ciamlogin.com');
  if (authorityUrl.protocol !== 'https:' || !allowedAuthority ||
    authorityUrl.port ||
    authorityUrl.username || authorityUrl.password || authorityUrl.search || authorityUrl.hash ||
    !['/', `/${tenantId}`].includes(authorityUrl.pathname)) {
    ctx.addIssue({
      code: 'custom',
      path: ['ENTRA_AUTHORITY'],
      message: 'ENTRA_AUTHORITY deve essere un authority HTTPS Microsoft tenant-specifica',
    });
  }
  if (metadata.protocol !== 'https:' || metadata.port || metadata.hostname !== authorityUrl.hostname ||
    metadata.username || metadata.password || metadata.search || metadata.hash ||
    metadata.pathname !== `/${tenantId}/v2.0/.well-known/openid-configuration`) {
    ctx.addIssue({
      code: 'custom',
      path: ['ENTRA_OPENID_METADATA_URL'],
      message: 'Il metadata OpenID deve usare HTTPS e il dominio authority configurato',
    });
  }
});

export const defaultChatContextTokens = 1_200;
const modelEnvironment = z.object({
  MODEL_BASE_URL: z.url().transform((value) => new URL(value)).refine((url) =>
    ['http:', 'https:'].includes(url.protocol) &&
    (url.hostname === '127.0.0.1' || url.hostname === 'host.docker.internal' || isPrivateIpv4(url.hostname)) &&
    !url.username && !url.password && !url.search && !url.hash &&
    /^\/v1\/?$/.test(url.pathname)
  ).transform((url) => new URL('/v1', url).href).prefault('http://127.0.0.1:11434/v1'),
  MODEL_NAME: envValue.default('qwen3:1.7b'),
  MODEL_TIMEOUT_MS: z.coerce.number().int().min(1000).max(180_000).default(60_000),
  CHAT_CONTEXT_TOKENS: z.coerce.number().int().min(128).max(65_536).default(defaultChatContextTokens),
});

const serverEnvironment = storageEnvironment.extend({
  AUTH_STRATEGY: z.literal('entra').default('entra'),
  KINHUB_HOST: z.string().refine((host) =>
    host === '127.0.0.1' || host === '0.0.0.0' || isPrivateIpv4(host)).default('127.0.0.1'),
  KINHUB_PORT: z.coerce.number().int().min(1).max(65535).default(8443),
  KINHUB_CONTAINER_BIND: z.enum(['true', 'false']).default('false'),
  TLS_CERT_PATH: envValue.optional(),
  TLS_KEY_PATH: envValue.optional()
}).refine((env) => Boolean(env.TLS_CERT_PATH) === Boolean(env.TLS_KEY_PATH), {
  path: ['TLS_CERT_PATH', 'TLS_KEY_PATH'],
  message: 'Certificato e chiave TLS devono essere configurati insieme'
}).refine((env) =>
  env.KINHUB_HOST !== '0.0.0.0' || env.KINHUB_CONTAINER_BIND === 'true', {
  path: ['KINHUB_CONTAINER_BIND'],
  message: '0.0.0.0 è consentito solo con KINHUB_CONTAINER_BIND=true'
}).refine((env) =>
  env.KINHUB_HOST === '127.0.0.1' ||
    env.KINHUB_HOST === '0.0.0.0' && env.KINHUB_CONTAINER_BIND === 'true' ||
    isPrivateIpv4(env.KINHUB_HOST) && Boolean(env.TLS_CERT_PATH) && Boolean(env.TLS_KEY_PATH), {
  path: ['TLS_CERT_PATH', 'TLS_KEY_PATH'],
  message: 'Il bind LAN richiede certificato e chiave TLS'
});

function parseEnvironment<T>(schema: z.ZodType<T>, input = process.env): T {
  const result = schema.safeParse(input);
  if (!result.success) {
    const invalid = result.error.issues.map((issue) => issue.path.join('.'));
    throw new Error(`Configurazione non valida: ${[...new Set(invalid)].join(', ')}.`);
  }
  return result.data;
}

function databasePath(path?: string) {
  // Keep the historical Compose database location across the Entra cutover.
  return path ?? './data/kinhub-local.sqlite';
}

export function readServerEnvironment() {
  const env = parseEnvironment(serverEnvironment);
  const entra = parseEnvironment(entraEnvironment);
  return {
    ...env,
    DATABASE_PATH: databasePath(env.DATABASE_PATH),
    auth: {
      strategy: 'entra' as const,
      env: {
        ...entra,
        ENTRA_AUTHORITY: entra.ENTRA_AUTHORITY ??
          `https://login.microsoftonline.com/${entra.ENTRA_TENANT_ID}`,
      },
    },
    model: parseEnvironment(modelEnvironment),
  };
}

export function readSeedEnvironment() {
  const env = parseEnvironment(storageEnvironment.extend({
    AUTH_STRATEGY: z.literal('entra').default('entra'),
  }).and(entraEnvironment));
  return { ...env, DATABASE_PATH: databasePath(env.DATABASE_PATH) };
}
