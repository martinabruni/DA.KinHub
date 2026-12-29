import { createTokenExchange, createTokenVerifier, type Identity, type TokenVerifier } from '../auth.js';
import type { readServerEnvironment } from '../config.js';

export type AuthStrategy = {
  publicConfig: {
    strategy: 'entra'; tenantId: string; authority?: string; clientId: string; chatScope: string;
  };
  verifyChat(token: string): Promise<Identity>;
  verifyMcp: TokenVerifier;
  delegate(token: string): Promise<{ token: string; release?(): void }>;
};

export function createAuthStrategy(config: ReturnType<typeof readServerEnvironment>['auth']): AuthStrategy {
  const { env } = config;
  const tenantId = env.ENTRA_TENANT_ID;
  const authorityUrl = new URL(env.ENTRA_AUTHORITY);
  const oboAuthority = authorityUrl.pathname === '/'
    ? new URL(tenantId, authorityUrl).href.replace(/\/$/, '')
    : env.ENTRA_AUTHORITY;
  const exchangeToken = createTokenExchange({
    tenantId,
    clientId: env.ENTRA_CHAT_CLIENT_ID,
    clientSecret: env.ENTRA_CHAT_CLIENT_SECRET,
    mcpScope: `api://${env.ENTRA_MCP_CLIENT_ID}/${env.ENTRA_MCP_SCOPE}`,
    authority: env.ENTRA_AUTHORITY,
    oboAuthority,
  });
  return {
    publicConfig: {
      strategy: 'entra',
      tenantId,
      authority: env.ENTRA_AUTHORITY,
      clientId: env.ENTRA_PWA_CLIENT_ID,
      chatScope: `api://${env.ENTRA_CHAT_CLIENT_ID}/${env.ENTRA_CHAT_SCOPE}`,
    },
    verifyChat: createTokenVerifier({
      tenantId,
      authority: env.ENTRA_AUTHORITY,
      metadataUrl: env.ENTRA_OPENID_METADATA_URL,
      audience: env.ENTRA_CHAT_CLIENT_ID,
      scope: env.ENTRA_CHAT_SCOPE,
      authorizedClientId: env.ENTRA_PWA_CLIENT_ID,
    }),
    verifyMcp: createTokenVerifier({
      tenantId,
      authority: env.ENTRA_AUTHORITY,
      metadataUrl: env.ENTRA_OPENID_METADATA_URL,
      audience: env.ENTRA_MCP_CLIENT_ID,
      scope: env.ENTRA_MCP_SCOPE,
      authorizedClientId: env.ENTRA_CHAT_CLIENT_ID,
    }),
    async delegate(token) {
      return { token: await exchangeToken(token) };
    },
  };
}
