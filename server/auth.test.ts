import { afterEach, expect, it, vi } from 'vitest';
import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT } from 'jose';
import { AuthError, createTokenVerifier } from './auth.js';

const tenantId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const audience = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const authorizedClientId = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const objectId = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
const authority = 'https://tenant.example.ciamlogin.com/';
const metadataUrl = `https://tenant.example.ciamlogin.com/${tenantId}/v2.0/.well-known/openid-configuration`;
const issuer = `https://${tenantId}.ciamlogin.com/${tenantId}/v2.0`;
const jwksUrl = `https://tenant.example.ciamlogin.com/${tenantId}/discovery/v2.0/keys`;

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it('loads HTTPS discovery metadata and validates an External ID token against its declared issuer/JWKS', async () => {
  const { publicKey, privateKey } = await generateKeyPair('RS256');
  const jwk = await exportJWK(publicKey);
  jwk.kid = 'fixture-key';
  jwk.alg = 'RS256';

  const fetchMock = vi.fn(async (_input: RequestInfo | URL) => new Response(JSON.stringify({
    issuer,
    jwks_uri: jwksUrl,
  }), { status: 200, headers: { 'content-type': 'application/json' } }));
  vi.stubGlobal('fetch', fetchMock);

  const verify = createTokenVerifier({
    tenantId,
    audience,
    scope: 'Chat.Access',
    authorizedClientId,
    authority,
    metadataUrl,
    jwks: createLocalJWKSet({ keys: [jwk] }),
  });
  const token = await new SignJWT({
    tid: tenantId,
    oid: objectId,
    ver: '2.0',
    azp: authorizedClientId,
    scp: 'Chat.Access',
    name: 'Fixture User',
  })
    .setProtectedHeader({ alg: 'RS256', kid: 'fixture-key' })
    .setIssuer(issuer)
    .setAudience(audience)
    .setIssuedAt()
    .setNotBefore('0s')
    .setExpirationTime('5m')
    .sign(privateKey);

  await expect(verify(token)).resolves.toEqual({
    tenantId,
    objectId,
    displayName: 'Fixture User',
  });
  expect(fetchMock).toHaveBeenCalledTimes(1);
  expect(fetchMock.mock.calls[0]?.[0]).toBe(metadataUrl);
});

it('espone email solo da un claim Entra esplicitamente marcato verified', async () => {
  const { publicKey, privateKey } = await generateKeyPair('RS256');
  const verify = createTokenVerifier({
    tenantId, audience, scope: 'Chat.Access', authorizedClientId,
    jwks: async () => publicKey,
  })
  const sign = async (emailVerified: boolean) => new SignJWT({
    tid: tenantId, oid: objectId, ver: '2.0', azp: authorizedClientId,
    scp: 'Chat.Access', email: '  FAMILY@example.test  ', email_verified: emailVerified,
  }).setProtectedHeader({ alg: 'RS256' }).setIssuer(`https://login.microsoftonline.com/${tenantId}/v2.0`)
    .setAudience(audience).setNotBefore('0s').setExpirationTime('5m').sign(privateKey)

  await expect(verify(await sign(true))).resolves.toMatchObject({ verifiedEmail: 'family@example.test' })
  await expect(verify(await sign(false))).resolves.not.toHaveProperty('verifiedEmail')
})

it('rejects discovery metadata whose issuer or JWKS host is not trusted', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({
    issuer: 'https://attacker.example/issuer',
    jwks_uri: 'https://attacker.example/keys',
  }), { status: 200, headers: { 'content-type': 'application/json' } })));

  const verify = createTokenVerifier({
    tenantId,
    audience,
    scope: 'Chat.Access',
    authorizedClientId,
    authority,
    metadataUrl,
    jwks: async () => {
      throw new Error('Should not use keys from untrusted metadata');
    },
  });
  await expect(verify('fixture.token.value')).rejects.toMatchObject({
    code: 'SERVICE_UNAVAILABLE',
  } satisfies Partial<AuthError>);
});

it('rejects nonstandard ports in issuer or JWKS URLs', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({
    issuer: `https://${tenantId}.ciamlogin.com:8443/${tenantId}/v2.0`,
    jwks_uri: jwksUrl,
  }), { status: 200, headers: { 'content-type': 'application/json' } })));
  const verify = createTokenVerifier({
    tenantId,
    audience,
    scope: 'Chat.Access',
    authorizedClientId,
    authority,
    metadataUrl,
    jwks: async () => {
      throw new Error('Untrusted metadata must not be used');
    },
  });
  await expect(verify('fixture.token.value')).rejects.toMatchObject({ code: 'SERVICE_UNAVAILABLE' });
});

it('retries metadata discovery after a temporary fetch failure', async () => {
  const { publicKey } = await generateKeyPair('RS256');
  const jwk = await exportJWK(publicKey);
  jwk.kid = 'fixture-key';
  const fetchMock = vi.fn()
    .mockResolvedValueOnce(new Response('unavailable', { status: 503 }))
    .mockResolvedValueOnce(new Response(JSON.stringify({ issuer, jwks_uri: jwksUrl }), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    }));
  vi.stubGlobal('fetch', fetchMock);
  const verify = createTokenVerifier({
    tenantId,
    audience,
    scope: 'Chat.Access',
    authorizedClientId,
    authority,
    metadataUrl,
    jwks: createLocalJWKSet({ keys: [jwk] }),
  });

  await expect(verify('fixture.token.value')).rejects.toMatchObject({ code: 'SERVICE_UNAVAILABLE' });
  await expect(verify('fixture.token.value')).rejects.toMatchObject({ code: 'UNAUTHENTICATED' });
  expect(fetchMock).toHaveBeenCalledTimes(2);
});

it('coalesces concurrent discovery and expires its cache from successful resolution', async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-01-01T00:00:00Z'));
  const fetchMock = vi.fn(async (_input: RequestInfo | URL) => new Response(JSON.stringify({
    issuer,
    jwks_uri: jwksUrl,
  }), { status: 200, headers: { 'content-type': 'application/json' } }));
  vi.stubGlobal('fetch', fetchMock);
  const verify = createTokenVerifier({
    tenantId,
    audience,
    scope: 'Chat.Access',
    authorizedClientId,
    authority,
    metadataUrl,
    jwks: async () => {
      throw new Error('Malformed token should not request keys');
    },
  });

  const initialCalls = Array.from({ length: 8 }, () => verify('fixture.token.value'));
  await Promise.all(initialCalls.map((call) => expect(call).rejects.toMatchObject({ code: 'UNAUTHENTICATED' })));
  expect(fetchMock).toHaveBeenCalledTimes(1);

  await expect(verify('fixture.token.value')).rejects.toMatchObject({ code: 'UNAUTHENTICATED' });
  expect(fetchMock).toHaveBeenCalledTimes(1);

  await vi.advanceTimersByTimeAsync(60 * 60_000 + 1);
  await expect(verify('fixture.token.value')).rejects.toMatchObject({ code: 'UNAUTHENTICATED' });
  expect(fetchMock).toHaveBeenCalledTimes(2);
  vi.useRealTimers();
});

it('reuses the Workforce JWKS resolver across tokens', async () => {
  const { publicKey, privateKey } = await generateKeyPair('RS256');
  const jwk = await exportJWK(publicKey);
  jwk.kid = 'workforce-key';
  jwk.alg = 'RS256';
  const fetchMock = vi.fn(async (_input: RequestInfo | URL) => new Response(JSON.stringify({ keys: [jwk] }), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  }));
  vi.stubGlobal('fetch', fetchMock);
  const workforceAuthority = `https://login.microsoftonline.com/${tenantId}`;
  const workforceIssuer = `${workforceAuthority}/v2.0`;
  const verify = createTokenVerifier({
    tenantId,
    audience,
    scope: 'Chat.Access',
    authorizedClientId,
    authority: workforceAuthority,
  });
  const token = await new SignJWT({
    tid: tenantId,
    oid: objectId,
    ver: '2.0',
    azp: authorizedClientId,
    scp: 'Chat.Access',
  })
    .setProtectedHeader({ alg: 'RS256', kid: 'workforce-key' })
    .setIssuer(workforceIssuer)
    .setAudience(audience)
    .setIssuedAt()
    .setNotBefore('0s')
    .setExpirationTime('5m')
    .sign(privateKey);

  await expect(verify(token)).resolves.toMatchObject({ tenantId, objectId });
  await expect(verify(token)).resolves.toMatchObject({ tenantId, objectId });
  expect(fetchMock).toHaveBeenCalledTimes(1);
});
