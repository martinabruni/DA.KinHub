import { afterEach, describe, expect, it, vi } from 'vitest';
import { readServerEnvironment } from './config.js';

afterEach(() => {
  vi.unstubAllEnvs();
});

function configure(values: Record<string, string>) {
  vi.stubEnv('AUTH_STRATEGY', 'entra');
  vi.stubEnv('MODEL_BASE_URL', undefined);
  vi.stubEnv('MODEL_NAME', undefined);
  vi.stubEnv('CHAT_CONTEXT_TOKENS', undefined);
  vi.stubEnv('KINHUB_HOST', '127.0.0.1');
  vi.stubEnv('KINHUB_CONTAINER_BIND', 'false');
  vi.stubEnv('TLS_CERT_PATH', undefined);
  vi.stubEnv('TLS_KEY_PATH', undefined);
  vi.stubEnv('ENTRA_AUTHORITY', undefined);
  vi.stubEnv('ENTRA_OPENID_METADATA_URL', undefined);
  vi.stubEnv('ENTRA_TENANT_ID', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa');
  vi.stubEnv('ENTRA_PWA_CLIENT_ID', '11111111-1111-4111-8111-111111111111');
  vi.stubEnv('ENTRA_CHAT_CLIENT_ID', '22222222-2222-4222-8222-222222222222');
  vi.stubEnv('ENTRA_CHAT_CLIENT_SECRET', 'test-secret');
  vi.stubEnv('ENTRA_MCP_CLIENT_ID', '33333333-3333-4333-8333-333333333333');
  for (const [key, value] of Object.entries(values)) vi.stubEnv(key, value);
}

describe('container and host model networking configuration', () => {
  it('accepts a container wildcard bind only with the explicit container opt-in', () => {
    configure({ KINHUB_HOST: '0.0.0.0' });
    expect(() => readServerEnvironment()).toThrow(/Configurazione non valida/);

    configure({ KINHUB_HOST: '0.0.0.0', KINHUB_CONTAINER_BIND: 'true' });
    expect(readServerEnvironment().KINHUB_HOST).toBe('0.0.0.0');
  });

  it('requires the wildcard opt-in independently of TLS', () => {
    configure({
      KINHUB_HOST: '0.0.0.0',
      TLS_CERT_PATH: '/cert.pem',
      TLS_KEY_PATH: '/key.pem',
    });
    expect(() => readServerEnvironment()).toThrow(/KINHUB_CONTAINER_BIND/);

    configure({
      KINHUB_HOST: '0.0.0.0',
      KINHUB_CONTAINER_BIND: 'true',
      TLS_CERT_PATH: '/cert.pem',
      TLS_KEY_PATH: '/key.pem',
    });
    expect(readServerEnvironment().KINHUB_HOST).toBe('0.0.0.0');
  });

  it('keeps TLS mandatory for a LAN bind', () => {
    configure({ KINHUB_HOST: '192.168.1.20' });
    expect(() => readServerEnvironment()).toThrow(/TLS_CERT_PATH/);

    configure({ KINHUB_HOST: '192.168.1.20', TLS_CERT_PATH: '/cert.pem' });
    expect(() => readServerEnvironment()).toThrow(/TLS_KEY_PATH/);

    configure({
      KINHUB_HOST: '192.168.1.20',
      TLS_CERT_PATH: '/cert.pem',
      TLS_KEY_PATH: '/key.pem',
    });
    expect(readServerEnvironment().KINHUB_HOST).toBe('192.168.1.20');
  });

  it('allows the Docker Desktop host gateway for Ollama', () => {
    configure({ MODEL_BASE_URL: 'http://host.docker.internal:11434/v1' });
    expect(readServerEnvironment().model?.MODEL_BASE_URL)
      .toBe('http://host.docker.internal:11434/v1');
  });

  it('defaults to Ollama on the host with qwen3:1.7b', () => {
    configure({});
    expect(readServerEnvironment().model).toMatchObject({
      MODEL_BASE_URL: 'http://127.0.0.1:11434/v1',
      MODEL_NAME: 'qwen3:1.7b',
      CHAT_CONTEXT_TOKENS: 1_200,
    });
  });

  it('accepts a configured conversation budget and rejects invalid values', () => {
    configure({ CHAT_CONTEXT_TOKENS: '2400' });
    expect(readServerEnvironment().model.CHAT_CONTEXT_TOKENS).toBe(2400);
    configure({ CHAT_CONTEXT_TOKENS: '1.5' });
    expect(() => readServerEnvironment()).toThrow(/CHAT_CONTEXT_TOKENS/);
  });
});

describe('External ID configuration', () => {
  const tenantId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';

  it('keeps existing workforce defaults and sets KinHub delegated scope by default', () => {
    configure({
      ENTRA_TENANT_ID: tenantId,
    });

    const config = readServerEnvironment().auth;
    expect(config.strategy).toBe('entra');
    if (config.strategy !== 'entra') throw new Error('Expected Entra strategy');
    expect(config.env.ENTRA_AUTHORITY).toBe(`https://login.microsoftonline.com/${tenantId}`);
    expect(config.env.ENTRA_MCP_SCOPE).toBe('KinHub.Access');
  });

  it('accepts explicit HTTPS External ID authority and metadata on the same host', () => {
    configure({
      ENTRA_TENANT_ID: tenantId,
      ENTRA_AUTHORITY: 'https://tenant.example.ciamlogin.com/',
      ENTRA_OPENID_METADATA_URL: `https://tenant.example.ciamlogin.com/${tenantId}/v2.0/.well-known/openid-configuration`,
    });

    const config = readServerEnvironment().auth;
    expect(config.strategy).toBe('entra');
    if (config.strategy !== 'entra') throw new Error('Expected Entra strategy');
    expect(config.env.ENTRA_AUTHORITY).toBe('https://tenant.example.ciamlogin.com/');
    expect(config.env.ENTRA_OPENID_METADATA_URL)
      .toBe(`https://tenant.example.ciamlogin.com/${tenantId}/v2.0/.well-known/openid-configuration`);
  });

  it('rejects insecure, mismatched, or incomplete metadata configuration', () => {
    const base = {
      ENTRA_TENANT_ID: tenantId,
    };
    configure({
      ...base,
      ENTRA_AUTHORITY: 'http://tenant.example.ciamlogin.com/',
      ENTRA_OPENID_METADATA_URL: `http://tenant.example.ciamlogin.com/${tenantId}/v2.0/.well-known/openid-configuration`,
    });
    expect(() => readServerEnvironment()).toThrow(/ENTRA_AUTHORITY/);

    configure({
      ...base,
      ENTRA_AUTHORITY: 'https://tenant.example.ciamlogin.com/',
      ENTRA_OPENID_METADATA_URL: `https://other.ciamlogin.com/${tenantId}/v2.0/.well-known/openid-configuration`,
    });
    expect(() => readServerEnvironment()).toThrow(/ENTRA_OPENID_METADATA_URL/);

    configure({
      ...base,
      ENTRA_AUTHORITY: 'https://tenant.example.ciamlogin.com:8443/',
      ENTRA_OPENID_METADATA_URL: `https://tenant.example.ciamlogin.com:8443/${tenantId}/v2.0/.well-known/openid-configuration`,
    });
    expect(() => readServerEnvironment()).toThrow(/ENTRA_AUTHORITY|ENTRA_OPENID_METADATA_URL/);

    configure({ ...base, ENTRA_AUTHORITY: 'https://tenant.example.ciamlogin.com/' });
    expect(() => readServerEnvironment()).toThrow(/ENTRA_AUTHORITY/);
  });

  it('rejects the removed local authentication strategy', () => {
    configure({ AUTH_STRATEGY: 'local' });
    expect(() => readServerEnvironment()).toThrow(/AUTH_STRATEGY/);
  });
});
