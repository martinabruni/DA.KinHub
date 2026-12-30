import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import Fastify, { LogController } from 'fastify';
import { createLocalAgent } from './agent/agent.js';
import { createAuthStrategy } from './auth/factory.js';
import { createChatApp } from './chat.js';
import { readServerEnvironment } from './config.js';
import { registerMcp } from './mcp/server.js';
import { openStore } from './mcp/store.js';

async function main() {
  const env = readServerEnvironment();
  const webRoot = fileURLToPath(new URL('../../web/dist/', import.meta.url));
  await readFile(new URL('../../web/dist/index.html', import.meta.url));
  const https = env.TLS_CERT_PATH && env.TLS_KEY_PATH ? {
    cert: await readFile(env.TLS_CERT_PATH),
    key: await readFile(env.TLS_KEY_PATH),
  } : undefined;

  const store = openStore(env.DATABASE_PATH);
  const auth = createAuthStrategy(env.auth);
  const mcp = Fastify({
    logger: true,
    logController: new LogController({ disableRequestLogging: true }),
    requestIdHeader: false,
    bodyLimit: 16_384,
  });
  mcp.addHook('onClose', async () => store.close());
  registerMcp(mcp, store, auth.verifyMcp);
  const mcpUrl = await mcp.listen({ host: '127.0.0.1', port: 0 });

  const chat = createChatApp({
    auth,
    store,
    chatContextTokens: env.model.CHAT_CONTEXT_TOKENS,
    agent: createLocalAgent({
      mcpUrl: `${mcpUrl}/mcp`,
      model: env.model && {
        modelBaseUrl: env.model.MODEL_BASE_URL,
        model: env.model.MODEL_NAME,
        modelTimeoutMs: env.model.MODEL_TIMEOUT_MS,
      },
    }),
    webRoot,
    https,
    logger: true,
  });

  const close = async () => {
    try {
      await chat.close();
    } finally {
      await mcp.close();
    }
  };
  try {
    await chat.listen({ host: env.KINHUB_HOST, port: env.KINHUB_PORT });
  } catch {
    await close();
    throw new Error('Impossibile avviare il listener della PWA e della Chat API.');
  }
  const shutdown = () => {
    void close().catch(() => { process.exitCode = 1; });
  };
  process.once('SIGINT', shutdown);
  process.once('SIGTERM', shutdown);
}

main().catch((error: unknown) => {
  // Configuration failures carry field names only. Do not print arbitrary startup errors.
  const message = error instanceof Error && error.message.startsWith('Configurazione non valida:')
    ? error.message
    : 'Impossibile avviare KinHub. Controlla la build, la configurazione, i file TLS e il database.';
  console.error(message);
  process.exitCode = 1;
});
