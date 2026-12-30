import { ConfidentialClientApplication, InteractionRequiredAuthError, ServerError } from '@azure/msal-node';
import { createRemoteJWKSet, errors, jwtVerify } from 'jose';
import type { JWTVerifyGetKey } from 'jose';
import { z } from 'zod';

export type Identity = { tenantId: string; objectId: string; displayName?: string; verifiedEmail?: string };
export type TokenVerifier = (token: string) => Promise<Identity>;
type AuthCode = 'UNAUTHENTICATED' | 'ACCESS_DENIED' | 'SERVICE_UNAVAILABLE';

export class AuthError extends Error {
  constructor(readonly code: AuthCode) {
    super(code);
  }
}

export function bearerToken(header: string | undefined): string {
  const token = /^Bearer ([\w.-]+)$/i.exec(header ?? '')?.[1];
  if (!token) throw new AuthError('UNAUTHENTICATED');
  return token;
}

type TokenOptions = {
  tenantId: string;
  audience: string;
  scope: string;
  authorizedClientId: string;
  metadataUrl?: string;
  authority?: string;
  jwks?: JWTVerifyGetKey;
};

const uuid = z.uuid();
const openIdMetadataSchema = z.object({
  issuer: z.url(),
  jwks_uri: z.url(),
}).passthrough();
const discoveryCacheDuration = 60 * 60_000;

export function createTokenVerifier(options: TokenOptions): TokenVerifier {
  const authority = options.authority ?? `https://login.microsoftonline.com/${options.tenantId}`;
  const legacyIssuer = `https://login.microsoftonline.com/${options.tenantId}/v2.0`;
  const legacyJwks = new URL(`${authority}/discovery/v2.0/keys`);
  const fallbackJwks = options.jwks ?? createRemoteJWKSet(legacyJwks, {
    timeoutDuration: 5_000,
    cooldownDuration: 30_000,
    cacheMaxAge: 10 * 60_000,
  });
  let discovery: Promise<{ issuer: string; jwks: JWTVerifyGetKey }> | undefined;
  let discoveryExpiresAt = 0;

  async function getVerificationKeys() {
    const authorityUrl = new URL(authority);
    const allowedAuthority = authorityUrl.hostname === 'login.microsoftonline.com' ||
      authorityUrl.hostname.endsWith('.ciamlogin.com');
    if (authorityUrl.protocol !== 'https:' || !allowedAuthority || authorityUrl.port ||
      authorityUrl.username || authorityUrl.password || authorityUrl.search || authorityUrl.hash ||
      !['/', `/${options.tenantId}`].includes(authorityUrl.pathname)) {
      throw new Error('Authority does not match the configured tenant');
    }
    if (!options.metadataUrl) {
      return { issuer: legacyIssuer, jwks: fallbackJwks };
    }

    if (Date.now() >= discoveryExpiresAt) discovery = undefined;
    if (!discovery) {
      const request = (async () => {
        const metadataUrl = new URL(options.metadataUrl!);
        if (metadataUrl.protocol !== 'https:' || metadataUrl.hostname !== authorityUrl.hostname ||
          metadataUrl.port ||
          metadataUrl.username || metadataUrl.password || metadataUrl.search || metadataUrl.hash ||
          metadataUrl.pathname !== `/${options.tenantId}/v2.0/.well-known/openid-configuration`) {
          throw new Error('OpenID metadata URL does not match the configured tenant authority');
        }
        const response = await fetch(options.metadataUrl!, {
          headers: { accept: 'application/json' },
          redirect: 'error',
          signal: AbortSignal.timeout(5_000),
        });
        if (!response.ok) throw new Error('OpenID metadata unavailable');
        const metadata = openIdMetadataSchema.parse(await response.json());
        const issuerUrl = new URL(metadata.issuer);
        const jwksUrl = new URL(metadata.jwks_uri);
        const issuerHost = issuerUrl.hostname;
        const trustedIssuerHost = issuerHost === authorityUrl.hostname ||
          issuerHost === `${options.tenantId}.ciamlogin.com`;
        if (issuerUrl.protocol !== 'https:' || !trustedIssuerHost ||
          issuerUrl.port || issuerUrl.username || issuerUrl.password || issuerUrl.search || issuerUrl.hash ||
          issuerUrl.pathname.replace(/\/$/, '') !== `/${options.tenantId}/v2.0` ||
          jwksUrl.protocol !== 'https:' || jwksUrl.hostname !== authorityUrl.hostname ||
          jwksUrl.port || jwksUrl.username || jwksUrl.password || jwksUrl.search || jwksUrl.hash ||
          jwksUrl.pathname !== `/${options.tenantId}/discovery/v2.0/keys`) {
          throw new Error('OpenID metadata does not match the configured tenant authority');
        }
        return {
          issuer: metadata.issuer,
          jwks: options.jwks ?? createRemoteJWKSet(jwksUrl, {
            timeoutDuration: 5_000,
            cooldownDuration: 30_000,
            cacheMaxAge: 10 * 60_000,
          }),
        };
      })();
      discoveryExpiresAt = Number.POSITIVE_INFINITY;
      discovery = request.then((result) => {
        discoveryExpiresAt = Date.now() + discoveryCacheDuration;
        return result;
      }).catch((error: unknown) => {
        discovery = undefined;
        discoveryExpiresAt = 0;
        throw error;
      });
    }
    return discovery;
  }

  return async (token) => {
    let payload;
    try {
      const { issuer, jwks } = await getVerificationKeys();
      ({ payload } = await jwtVerify(token, jwks, {
        algorithms: ['RS256'],
        issuer,
        audience: options.audience,
        requiredClaims: ['exp', 'nbf'],
      }));
    } catch (error) {
      if (error instanceof errors.JOSEError && !(error instanceof errors.JWKSTimeout)
        && !(error instanceof errors.JWKSInvalid) && error.code !== 'ERR_JOSE_GENERIC') {
        throw new AuthError('UNAUTHENTICATED');
      }
      throw new AuthError('SERVICE_UNAVAILABLE');
    }

    const objectId = uuid.safeParse(payload.oid);
    if (payload.ver !== '2.0' || payload.tid !== options.tenantId
      || payload.aud !== options.audience || !objectId.success || payload.idtyp === 'app') {
      throw new AuthError('UNAUTHENTICATED');
    }
    if (payload.azp !== options.authorizedClientId
      || typeof payload.scp !== 'string' || !payload.scp.split(' ').includes(options.scope)) {
      throw new AuthError('ACCESS_DENIED');
    }
    const displayName = typeof payload.name === 'string' ? payload.name.trim().slice(0, 256) : undefined;
    const verifiedEmail = payload.email_verified === true && typeof payload.email === 'string'
      ? payload.email.trim().toLowerCase()
      : undefined;
    return {
      tenantId: options.tenantId,
      objectId: objectId.data.toLowerCase(),
      ...(displayName && { displayName }),
      ...(verifiedEmail && { verifiedEmail }),
    };
  };
}

export type ExchangeToken = (chatAccessToken: string) => Promise<string>;

export function createTokenExchange(options: {
  tenantId: string;
  clientId: string;
  clientSecret: string;
  mcpScope: string;
  authority?: string;
  oboAuthority?: string;
}): ExchangeToken {
  const authority = options.authority ?? `https://login.microsoftonline.com/${options.tenantId}`;
  const client = new ConfidentialClientApplication({
    auth: {
      authority,
      clientId: options.clientId,
      clientSecret: options.clientSecret,
    },
  });

  return async (chatAccessToken) => {
    try {
      const result = await client.acquireTokenOnBehalfOf({
        oboAssertion: chatAccessToken,
        scopes: [options.mcpScope],
        authority: options.oboAuthority ?? authority,
        skipCache: true,
      });
      if (result?.accessToken) return result.accessToken;
    } catch (error) {
      if (error instanceof InteractionRequiredAuthError
        || (error instanceof ServerError && error.errorCode === 'invalid_grant')) {
        throw new AuthError('UNAUTHENTICATED');
      }
    }
    throw new AuthError('SERVICE_UNAVAILABLE');
  };
}
