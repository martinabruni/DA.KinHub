import fastifyStatic from '@fastify/static';
import Fastify, { LogController } from 'fastify';
import type { FastifyInstance, FastifyRequest, RawServerDefault } from 'fastify';
import type { Server as HttpsServer, ServerOptions as HttpsOptions } from 'node:https';
import { PassThrough } from 'node:stream';
import { z } from 'zod';
import { chatEventMediaType, type ChatEvent } from '../shared/chat-events.js';
import { estimateChatMessage, exceedsChatContext } from '../shared/chat-context.js';
import { chatTopics } from '../shared/conversations.js';
import { messages } from '../shared/i18n/index.js';
import { AgentError } from './agent/agent.js';
import type { ChatAgent } from './agent/agent.js';
import { AuthError, bearerToken } from './auth.js';
import type { AuthStrategy } from './auth/factory.js';
import { defaultChatContextTokens } from './config.js';
import { ConversationError, conversationsFor } from './conversations.js';
import type { Store } from './mcp/store.js';

const requestSchema = z.strictObject({ message: z.string().trim().min(1).max(2_000) });
const turnSchema = requestSchema.extend({ requestId: z.uuid().toLowerCase().optional() });
const chatParams = z.object({ chatId: z.uuid() });
const chatFields = z.strictObject({
  title: z.string().trim().min(1).max(60).optional(),
  topic: z.enum(chatTopics).optional(),
  sharedWithIds: z.array(z.string().min(1).max(256)).max(50)
    .refine((ids) => new Set(ids).size === ids.length).optional(),
});
const chatPatch = chatFields.refine(({ title, topic, sharedWithIds }) =>
  title !== undefined || topic !== undefined || sharedWithIds !== undefined);

const errorStatus = {
  INVALID_REQUEST: 400,
  INVALID_CHAT: 400,
  INVALID_CHAT_RECIPIENTS: 400,
  CHAT_NOT_FOUND: 404,
  UNAUTHENTICATED: 401,
  ACCESS_DENIED: 403,
  CHAT_BUSY: 409,
  TURN_UNCONFIRMED: 409,
  CHAT_CONTEXT_LIMIT: 422,
  UNSUPPORTED_REQUEST: 422,
  MODEL_UNAVAILABLE: 503,
  SERVICE_UNAVAILABLE: 503,
  CONSULTATION_FAILED: 502,
  INTERNAL_ERROR: 500,
} satisfies Record<keyof typeof messages.apiErrors, number>;

function publicError(cause: unknown, request: FastifyRequest) {
  let code: keyof typeof errorStatus = 'INTERNAL_ERROR';
  if (cause instanceof AuthError || cause instanceof AgentError || cause instanceof ConversationError) {
    code = cause.code;
  } else if (cause instanceof Error && 'statusCode' in cause
    && typeof cause.statusCode === 'number' && cause.statusCode >= 400 && cause.statusCode < 500) {
    code = request.routeOptions.url?.startsWith('/api/chats') ? 'INVALID_CHAT' : 'INVALID_REQUEST';
  }
  const status = errorStatus[code];
  request.log[status >= 500 ? 'error' : 'warn']({ status, code }, 'Chat API request failed');
  return { status, error: { code, message: messages.apiErrors[code] } };
}

export function createChatApp(options: {
  auth: AuthStrategy;
  agent: ChatAgent;
  store: Store;
  chatContextTokens?: number;
  webRoot?: string;
  https?: HttpsOptions;
  logger?: boolean;
}) {
  const serverOptions = {
    logger: options.logger ?? false,
    logController: new LogController({ disableRequestLogging: true }),
    requestIdHeader: false as const,
    bodyLimit: 16_384,
  };
  return options.https
    ? registerRoutes(Fastify({ ...serverOptions, https: options.https }), options)
    : registerRoutes(Fastify(serverOptions), options);
}

function registerRoutes<Server extends RawServerDefault | HttpsServer>(
  app: FastifyInstance<Server>,
  options: Parameters<typeof createChatApp>[0],
): FastifyInstance<Server> {
  app.addHook('onRequest', (request, reply, done) => {
    reply.header('X-Content-Type-Options', 'nosniff');
    reply.header('Referrer-Policy', 'no-referrer');
    if (request.url.startsWith('/api/')) reply.header('Cache-Control', 'no-store');
    done();
  });

  app.setErrorHandler((cause, request, reply) => {
    const { status, error } = publicError(cause, request);
    if (status === 401) reply.header('WWW-Authenticate', 'Bearer');
    return reply.code(status).send({ error });
  });

  const { auth } = options;
  const contextLimit = options.chatContextTokens ?? defaultChatContextTokens;
  const activeTurns = new Set<string>();
  function chatCredential(request: FastifyRequest) {
    return bearerToken(request.headers.authorization);
  }

  async function authenticatedChat(request: FastifyRequest) {
    const token = chatCredential(request);
    const identity = await auth.verifyChat(token);
    return { token, chats: conversationsFor(options.store, identity) };
  }

  app.get('/api/config', () => auth.publicConfig);
  app.get('/api/me', async (request) => {
    const { chats } = await authenticatedChat(request);
    return { ...chats.profile(), contextLimit };
  });
  app.get('/api/chats', async (request) => {
    const { chats } = await authenticatedChat(request);
    return { chats: chats.list() };
  });
  app.post('/api/chats', async (request, reply) => {
    const { chats } = await authenticatedChat(request);
    const chat = chats.create(chatInput(chatFields, request.body));
    return reply.code(201).header('Location', `/api/chats/${chat.id}`).send({
      ...chat, context: { limit: contextLimit, used: 0 },
    });
  });
  app.get('/api/chats/:chatId', async (request) => {
    const { chats } = await authenticatedChat(request);
    const detail = chats.detail(chatInput(chatParams, request.params).chatId);
    const used = detail.messages.reduce((total, { text }) => total + estimateChatMessage(text), 0);
    return { ...detail, context: { limit: contextLimit, used } };
  });
  app.patch('/api/chats/:chatId', async (request) => {
    const { chats } = await authenticatedChat(request);
    return chats.update(chatInput(chatParams, request.params).chatId, chatInput(chatPatch, request.body));
  });
  app.delete('/api/chats/:chatId', async (request, reply) => {
    const { chats } = await authenticatedChat(request);
    chats.delete(chatInput(chatParams, request.params).chatId);
    return reply.code(204).send();
  });
  app.post('/api/chats/:chatId/messages', async (request, reply) => {
    const { token, chats } = await authenticatedChat(request);
    const { chatId } = chatInput(chatParams, request.params);
    const { message, requestId } = chatInput(turnSchema, request.body);
    chats.requireOwner(chatId);
    const error = (code: 'CHAT_BUSY' | 'CHAT_CONTEXT_LIMIT') => ({
      code, message: messages.apiErrors[code],
    });
    if (activeTurns.has(chatId)) return reply.code(errorStatus.CHAT_BUSY).send({ error: error('CHAT_BUSY') });
    activeTurns.add(chatId);
    try {
      const stored = chats.detail(chatId).messages;
      const used = stored.reduce((total, { text }) => total + estimateChatMessage(text), 0);
      const context = { limit: contextLimit, used };
      const replay = requestId && chats.replayTurn(chatId, requestId, message);
      if (replay) return { ...replay, context };
      if (exceedsChatContext(context, message)) {
        return reply.code(errorStatus.CHAT_CONTEXT_LIMIT).send({ error: error('CHAT_CONTEXT_LIMIT'), context });
      }
      const delegated = await auth.delegate(token);
      try {
        const answer = await options.agent.answer(message, delegated.token, {
          context: stored.map(({ author, text }) => ({ role: author, content: text })),
          ...(requestId && { beforeToolWrite: () => chats.markTurnBeforeWrite(chatId, requestId) }),
        });
        // The session or the chat may have been revoked while the agent was running.
        await auth.verifyChat(token);
        return {
          answer, messages: chats.recordTurn(chatId, message, answer, requestId),
          context: { limit: contextLimit, used: used + estimateChatMessage(message) + estimateChatMessage(answer) },
        };
      } finally {
        delegated.release?.();
      }
    } finally {
      activeTurns.delete(chatId);
    }
  });

  app.post('/api/chat', {
    async onRequest(request) {
      const token = chatCredential(request);
      await auth.verifyChat(token);
    },
  }, async (request, reply) => {
    const input = requestSchema.safeParse(request.body);
    if (!input.success) {
      return reply.code(errorStatus.INVALID_REQUEST).send({
        error: { code: 'INVALID_REQUEST', message: messages.apiErrors.INVALID_REQUEST },
      });
    }
    reply.header('Vary', 'Accept');
    const delegated = await auth.delegate(chatCredential(request));
    const answer = async (run?: Parameters<ChatAgent['answer']>[2]) => {
      try {
        return await options.agent.answer(input.data.message, delegated.token, run);
      } finally {
        delegated.release?.();
      }
    };

    if (!request.headers.accept?.split(',').some((type) => type.trim() === chatEventMediaType)) {
      return { answer: await answer() };
    }

    const stream = new PassThrough();
    const controller = new AbortController();
    function disconnect() {
      controller.abort();
      stream.destroy();
    }
    reply.raw.once('close', disconnect);
    if (reply.raw.destroyed) {
      disconnect();
      delegated.release?.();
      return reply;
    }
    function emit(event: ChatEvent) {
      if (!controller.signal.aborted) stream.write(`data: ${JSON.stringify(event)}\n\n`);
    }
    void (async () => {
      try {
        const text = await answer({
          signal: controller.signal,
          onProgress: (progress) => emit({ type: 'progress', progress }),
        });
        emit({ type: 'answer', answer: text });
      } catch (cause) {
        if (!controller.signal.aborted) emit({ type: 'error', error: publicError(cause, request).error });
      } finally {
        reply.raw.removeListener('close', disconnect);
        stream.end();
      }
    })();

    return reply.type(`${chatEventMediaType}; charset=utf-8`)
      .header('Cache-Control', 'no-store, no-transform')
      .header('X-Accel-Buffering', 'no')
      .send(stream);
  });

  if (options.webRoot) {
    app.register(fastifyStatic, {
      root: options.webRoot,
      dotfiles: 'deny',
      index: ['index.html'],
      cacheControl: false,
    });
  }
  return app;
}

function chatInput<T>(schema: z.ZodType<T>, value: unknown): T {
  const parsed = schema.safeParse(value);
  if (!parsed.success) throw new ConversationError('INVALID_CHAT');
  return parsed.data;
}
