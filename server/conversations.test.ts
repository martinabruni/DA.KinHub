import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { sql } from 'drizzle-orm';
import { generateKeyPair, SignJWT } from 'jose';
import { afterEach, expect, it, vi } from 'vitest';
import { estimateChatMessage } from '../shared/chat-context.js';
import { AgentError, type ChatAgent } from './agent/agent.js';
import { AuthError, createTokenVerifier, type TokenVerifier } from './auth.js';
import { createChatApp } from './chat.js';
import { DEMO_FAMILY_IDS, openStore, seedDemo, type Store } from './mcp/store.js';

const tenantId = 'c3b4df80-5416-4b13-bd27-dfe9c431a7f3';
const users = {
  ada: '173ef031-7383-43ae-8d55-25a4b082b5d7',
  luca: '384ba39b-4ffb-475b-98b7-60335fb5f5f8',
  nora: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
  milo: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
  guest: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd',
};
type User = keyof typeof users;
const userId = (user: User) => `${tenantId}:${users[user]}`;
const chatAnswer = 'Porta anche qualcosa da bere.';

const cleanup: Array<() => void | Promise<void>> = [];
afterEach(async () => {
  for (const close of cleanup.splice(0).reverse()) await close();
});

function seedFamily(store: Store) {
  seedDemo(store, { tenantId, firstUserId: users.ada, secondUserId: users.luca });
  store.db.run(sql`INSERT INTO members (family_id, user_id, name) VALUES
    (${DEMO_FAMILY_IDS.first}, ${userId('nora')}, 'Nora Rossi'),
    (${DEMO_FAMILY_IDS.first}, ${userId('milo')}, 'Milo Rossi')`);
}

const testVerifier: TokenVerifier = async (token) => {
  const user = (Object.keys(users) as User[]).find((key) => token === `signed-${key}`);
  if (!user) throw new AuthError('UNAUTHENTICATED');
  return { tenantId, objectId: users[user], displayName: 'Utente autenticato' };
};

function setup(store: Store, verifyChat = testVerifier, chatContextTokens?: number) {
  const release = vi.fn();
  const delegate = vi.fn(async () => ({ token: 'delegated-token', release }));
  const answer = vi.fn<ChatAgent['answer']>(async () => chatAnswer);
  const app = createChatApp({
    store,
    chatContextTokens,
    auth: {
      publicConfig: { strategy: 'entra', tenantId, clientId: 'frontend', chatScope: 'api://chat/Chat.Access' },
      verifyChat,
      async verifyMcp() { throw new Error('Not used'); },
      delegate,
    },
    agent: { answer },
  });
  cleanup.push(() => app.close());

  function request(method: 'GET' | 'POST' | 'PATCH' | 'DELETE', url: string, user?: User, payload?: object) {
    return app.inject({ method, url, headers: user && { authorization: `Bearer signed-${user}` }, payload });
  }
  return { app, request, answer, delegate, release };
}

function newStore(path = ':memory:') {
  const store = openStore(path);
  cleanup.push(() => store.close());
  return store;
}

it('richiede un token Entra delegato per la Chat API e ricava l’identità dal token verificato', async () => {
  const store = newStore();
  const { publicKey, privateKey } = await generateKeyPair('RS256');
  const verifyChat = createTokenVerifier({
    tenantId, audience: 'chat-api', scope: 'Chat.Access', authorizedClientId: 'frontend',
    jwks: async () => publicKey,
  });
  const { app, delegate } = setup(store, verifyChat);
  const sign = (audience: string, scope: string) => new SignJWT({
    tid: tenantId, oid: users.guest, ver: '2.0', scp: scope, azp: 'frontend', name: 'Nome verificato',
  }).setProtectedHeader({ alg: 'RS256' }).setIssuer(`https://login.microsoftonline.com/${tenantId}/v2.0`)
    .setAudience(audience).setNotBefore('0s').setExpirationTime('5m').sign(privateKey);

  const profile = async (audience: string, scope: string) => app.inject({
    url: '/api/me',
    headers: { authorization: `Bearer ${await sign(audience, scope)}`, 'x-kinhub-account': 'ada' },
  });
  expect((await profile('mcp-api', 'Chat.Access')).statusCode).toBe(401);
  expect((await profile('chat-api', 'Family.Read')).statusCode).toBe(403);
  expect((await profile('chat-api', 'Chat.Access')).json()).toMatchObject({
    user: { id: userId('guest'), name: 'Nome verificato', shortName: 'Nome' },
    familyMembers: [],
  });
  expect(delegate).not.toHaveBeenCalled();
});

it('espone il profilo e distingue chat proprie, private e condivise con accessi in sola lettura', async () => {
  const store = newStore();
  seedFamily(store);
  const { request, delegate, answer } = setup(store);
  expect((await request('GET', '/api/me')).statusCode).toBe(401);
  expect((await request('GET', '/api/chats')).statusCode).toBe(401);
  const me = await request('GET', '/api/me', 'ada');
  expect(me.headers['cache-control']).toBe('no-store');
  expect(me.json()).toEqual({
    contextLimit: 1200,
    user: { id: userId('ada'), name: 'Ada Rossi', shortName: 'Ada' },
    familyMembers: [
      { id: userId('milo'), name: 'Milo Rossi', shortName: 'Milo' },
      { id: userId('nora'), name: 'Nora Rossi', shortName: 'Nora' },
    ],
  });
  expect((await request('GET', '/api/me', 'guest')).json()).toMatchObject({
    user: { id: userId('guest'), name: 'Utente autenticato' }, familyMembers: [],
  });
  const guestChat = await request('POST', '/api/chats', 'guest', {});
  expect(guestChat.statusCode).toBe(201);
  expect(guestChat.json()).toMatchObject({ isOwned: true, isShared: false, owner: { name: 'Utente autenticato' } });
  expect((await request('PATCH', guestChat.headers.location!, 'guest', { sharedWithIds: [userId('ada')] })).statusCode).toBe(403);
  expect((await request('GET', guestChat.headers.location!, 'ada')).statusCode).toBe(404);

  const created = await request('POST', '/api/chats', 'ada', {});
  expect(created.statusCode).toBe(201);
  const chat = created.json();
  const url = `/api/chats/${chat.id}`;
  expect(created.headers.location).toBe(url);
  expect(chat).toMatchObject({
    title: 'Nuova chat', topic: 'ideas', isOwned: true, isShared: false,
    owner: { id: userId('ada') }, sharedWith: [], messages: [],
  });
  expect((await request('GET', url, 'nora')).json()).toEqual(
    (await request('GET', `/api/chats/${randomUUID()}`, 'nora')).json(),
  );
  expect((await request('GET', '/api/chats', 'nora')).json()).toEqual({ chats: [] });

  const update = await request('PATCH', url, 'ada', {
    title: '  Pranzo della domenica  ', topic: 'plans', sharedWithIds: [userId('nora')],
  });
  expect(update.statusCode).toBe(200);
  expect(update.json()).toMatchObject({
    title: 'Pranzo della domenica', topic: 'plans', isOwned: true, isShared: true,
    sharedWith: [{ id: userId('nora'), name: 'Nora Rossi', shortName: 'Nora' }],
  });
  expect((await request('GET', '/api/chats', 'nora')).json()).toEqual({
    chats: [{ ...update.json(), isOwned: false }],
  });
  expect((await request('GET', '/api/chats', 'ada')).json()).toEqual({ chats: [update.json()] });
  for (const user of ['milo', 'luca'] as const) {
    expect((await request('GET', url, user)).statusCode).toBe(404);
    expect((await request('PATCH', url, user, { title: 'Non autorizzata' })).statusCode).toBe(404);
    expect((await request('GET', '/api/chats', user)).json()).toEqual({ chats: [] });
  }
  const detail = await request('GET', url, 'nora');
  expect(detail.json()).toEqual({ ...update.json(), isOwned: false, messages: [], context: { limit: 1200, used: 0 } });
  expect((await request('PATCH', url, 'nora', { title: 'Dati falsi' })).statusCode).toBe(403);
  expect((await request('DELETE', url, 'nora')).statusCode).toBe(403);
  expect((await request('POST', `${url}/messages`, 'nora', { message: 'Ciao' })).statusCode).toBe(403);
  expect(delegate).not.toHaveBeenCalled();
  expect(answer).not.toHaveBeenCalled();

  const revoked = await request('PATCH', url, 'ada', { sharedWithIds: [] });
  expect(revoked.json()).toMatchObject({ isOwned: true, isShared: false, sharedWith: [] });
  expect((await request('GET', url, 'nora')).statusCode).toBe(404);
  expect((await request('GET', '/api/chats', 'nora')).json()).toEqual({ chats: [] });
});

it('valida condivisioni e payload e mantiene chat e permessi coerenti se una modifica fallisce', async () => {
  const store = newStore();
  seedFamily(store);
  const { request } = setup(store);
  expect((await request('POST', '/api/chats', 'ada', { ownerId: userId('nora') })).statusCode).toBe(400);
  const foreignShare = await request('POST', '/api/chats', 'ada', { sharedWithIds: [userId('luca')] });
  expect(foreignShare.statusCode).toBe(400);
  expect(foreignShare.json().error.code).toBe('INVALID_CHAT_RECIPIENTS');
  expect((await request('GET', '/api/chats', 'ada')).json()).toEqual({ chats: [] });

  const created = await request('POST', '/api/chats', 'ada', { title: 'Progetti', sharedWithIds: [userId('nora')] });
  const url = created.headers.location!;
  expect((await request('GET', '/api/chats/not-an-id', 'ada')).statusCode).toBe(400);
  for (const patch of [
    {}, { title: '   ' }, { title: 'a'.repeat(61) }, { topic: 'other' },
    { sharedWithIds: null }, { sharedWithIds: [userId('nora'), userId('nora')] },
    { title: 'Modifica parziale', sharedWithIds: [userId('ada')] },
    { title: 'Modifica parziale', sharedWithIds: [userId('milo'), userId('luca')] },
  ]) {
    expect((await request('PATCH', url, 'ada', patch)).statusCode).toBe(400);
  }
  expect((await request('GET', url, 'ada')).json()).toEqual(created.json());
  expect((await request('GET', url, 'milo')).statusCode).toBe(404);
  expect((await request('GET', url, 'nora')).statusCode).toBe(200);
  store.db.run(sql`INSERT INTO families (id, name) VALUES ('another-family', 'Altra famiglia')`);
  store.db.run(sql`INSERT INTO members (family_id, user_id, name) VALUES ('another-family', ${userId('ada')}, 'Altro nome')`);
  expect((await request('GET', url, 'nora')).json().owner.name).toBe('Ada Rossi');
  store.db.run(sql`DELETE FROM members WHERE family_id = 'another-family' AND user_id = ${userId('ada')}`);

  store.db.run(sql`DELETE FROM members WHERE user_id = ${userId('nora')}`);
  expect((await request('GET', url, 'nora')).statusCode).toBe(404);
  expect((await request('GET', url, 'ada')).json()).toMatchObject({ isShared: false, sharedWith: [] });
  expect((await request('PATCH', url, 'ada', { sharedWithIds: [userId('milo')] })).statusCode).toBe(200);
  store.db.run(sql`DELETE FROM members WHERE user_id = ${userId('ada')}`);
  expect((await request('GET', url, 'milo')).statusCode).toBe(404);
  expect((await request('GET', url, 'ada')).json()).toMatchObject({ isOwned: true, isShared: false, sharedWith: [] });
});

it('aggiunge le tabelle a SQLite esistente, conserva la cronologia al riavvio e la cancella con la chat', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'kinhub-conversations-'));
  cleanup.push(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, 'kinhub.sqlite');
  const legacyDb = new DatabaseSync(path);
  try {
    legacyDb.exec(`
      CREATE TABLE families (id TEXT PRIMARY KEY NOT NULL, name TEXT NOT NULL);
      CREATE TABLE members (family_id TEXT NOT NULL REFERENCES families(id), user_id TEXT NOT NULL,
        name TEXT NOT NULL, UNIQUE(family_id, user_id));
    `);
    legacyDb.prepare('INSERT INTO families VALUES (?, ?)').run(DEMO_FAMILY_IDS.first, 'Famiglia Ada');
    legacyDb.prepare('INSERT INTO members VALUES (?, ?, ?)').run(DEMO_FAMILY_IDS.first, userId('ada'), 'Ada Rossi');
  } finally {
    legacyDb.close();
  }

  const store = newStore(path);
  seedFamily(store);
  const { request, answer, release } = setup(store);
  const created = await request('POST', '/api/chats', 'ada', { sharedWithIds: [userId('nora')] });
  const url = created.headers.location!;
  const sent = await request('POST', `${url}/messages`, 'ada', { message: '  Che cosa porto?  ' });
  expect(sent.statusCode).toBe(200);
  expect(answer).toHaveBeenCalledWith('Che cosa porto?', 'delegated-token', { context: [] });
  expect(release).toHaveBeenCalledOnce();
  expect(sent.json()).toMatchObject({
    answer: chatAnswer,
    messages: [
      { author: 'user', authorId: userId('ada'), text: 'Che cosa porto?' },
      { author: 'assistant', authorId: null, text: chatAnswer },
    ],
  });

  const reopened = newStore(path);
  const restored = setup(reopened);
  const detail = await restored.request('GET', url, 'nora');
  expect(detail.statusCode).toBe(200);
  expect(detail.json()).toMatchObject({ isShared: true, isOwned: false, messages: sent.json().messages });
  expect((await restored.request('DELETE', url, 'ada')).statusCode).toBe(204);
  expect((await restored.request('GET', url, 'ada')).statusCode).toBe(404);
  expect((await restored.request('GET', '/api/chats', 'nora')).json()).toEqual({ chats: [] });
  expect(reopened.db.all(sql`SELECT id FROM chat_turns`)).toEqual([]);
  expect(reopened.db.all(sql`SELECT chat_id FROM chat_shares`)).toEqual([]);
});

it('passa solo la cronologia della chat autorizzata come contesto del follow-up', async () => {
  const store = newStore();
  seedFamily(store);
  const { request, answer } = setup(store);
  const first = await request('POST', '/api/chats', 'ada', {});
  const second = await request('POST', '/api/chats', 'ada', {});
  const firstUrl = first.headers.location!;
  const secondUrl = second.headers.location!;

  await request('POST', `${firstUrl}/messages`, 'ada', { message: 'Ho due liste chiamate Casa' });
  await request('POST', `${firstUrl}/messages`, 'ada', { message: 'Quella con il latte' });
  await request('POST', `${secondUrl}/messages`, 'ada', { message: 'Mostra le liste' });

  expect(answer).toHaveBeenNthCalledWith(1, 'Ho due liste chiamate Casa', 'delegated-token', { context: [] });
  expect(answer).toHaveBeenNthCalledWith(2, 'Quella con il latte', 'delegated-token', {
    context: [
      { role: 'user', content: 'Ho due liste chiamate Casa' },
      { role: 'assistant', content: chatAnswer },
    ],
  });
  expect(answer).toHaveBeenNthCalledWith(3, 'Mostra le liste', 'delegated-token', { context: [] });
});

it('applica il limite anche a Unicode, senza delegare o salvare i turni respinti', async () => {
  const store = newStore();
  seedFamily(store);
  const { request, answer, delegate } = setup(store, testVerifier, 128);
  const chat = await request('POST', '/api/chats', 'ada', { sharedWithIds: [userId('nora')] });
  const url = chat.headers.location!;
  const message = '🍎'.repeat(28);
  const rejected = await request('POST', `${url}/messages`, 'ada', { message: `${message}a`, requestId: randomUUID() });
  expect(rejected.statusCode).toBe(422);
  expect(rejected.json()).toMatchObject({ error: { code: 'CHAT_CONTEXT_LIMIT' }, context: { limit: 128, used: 0 } });
  expect(delegate).not.toHaveBeenCalled();
  expect(answer).not.toHaveBeenCalled();
  expect(store.db.all(sql`SELECT * FROM chat_turn_requests`)).toEqual([]);
  expect((await request('GET', url, 'ada')).json().messages).toEqual([]);

  const requestId = randomUUID();
  const accepted = await request('POST', `${url}/messages`, 'ada', { message, requestId });
  expect(accepted.statusCode).toBe(200);
  const context = { limit: 128, used: 128 + estimateChatMessage(chatAnswer) };
  expect(accepted.json().context).toEqual(context);
  const replay = await request('POST', `${url}/messages`, 'ada', { message, requestId });
  expect(replay.json()).toEqual(accepted.json());
  expect((await request('POST', `${url}/messages`, 'ada', { message: 'Altro' })).statusCode).toBe(422);
  expect((await request('POST', `${url}/messages`, 'nora', { message, requestId })).statusCode).toBe(403);
  expect((await request('POST', `${url}/messages`, 'luca', { message, requestId })).statusCode).toBe(404);
  expect(answer).toHaveBeenCalledOnce();
  expect(delegate).toHaveBeenCalledOnce();
  expect((await request('GET', url, 'nora')).json()).toMatchObject({
    isOwned: false, messages: accepted.json().messages, context,
  });
});

it('conserva una cronologia precedente più lunga del nuovo limite', async () => {
  const store = newStore();
  seedFamily(store);
  const previous = setup(store, testVerifier, 4_000);
  const url = (await previous.request('POST', '/api/chats', 'ada', {})).headers.location!;
  const sent = await previous.request('POST', `${url}/messages`, 'ada', { message: 'A'.repeat(1_500) });
  expect(sent.statusCode).toBe(200);
  const { request, answer } = setup(store);
  expect((await request('GET', url, 'ada')).json().messages).toEqual(sent.json().messages);
  expect((await request('POST', `${url}/messages`, 'ada', { message: 'Seguito' })).statusCode).toBe(422);
  expect(answer).not.toHaveBeenCalled();
});

it('impedisce invii concorrenti nella stessa sessione e rivaluta il limite dopo il commit', async () => {
  const store = newStore();
  seedFamily(store);
  const { request, answer } = setup(store, testVerifier, 128);
  const url = (await request('POST', '/api/chats', 'ada', {})).headers.location!;
  const otherUrl = (await request('POST', '/api/chats', 'ada', {})).headers.location!;
  const started = Promise.withResolvers<void>();
  const pending = Promise.withResolvers<string>();
  answer.mockImplementationOnce(() => {
    started.resolve();
    return pending.promise;
  });
  const send = request('POST', `${url}/messages`, 'ada', { message: 'a'.repeat(100) });
  try {
    await started.promise;
    const concurrent = await request('POST', `${url}/messages`, 'ada', { message: 'Altro' });
    expect(concurrent.statusCode).toBe(409);
    expect(concurrent.json().error.code).toBe('CHAT_BUSY');
    expect((await request('POST', `${otherUrl}/messages`, 'ada', { message: 'Altro' })).statusCode).toBe(200);
  } finally {
    pending.resolve(chatAnswer);
  }
  expect((await send).statusCode).toBe(200);
  expect((await request('POST', `${url}/messages`, 'ada', { message: 'Altro' })).statusCode).toBe(422);
  expect(answer).toHaveBeenCalledTimes(2);
});

it('non salva turni incompleti o risposte arrivate dopo la revoca della sessione o la cancellazione', async () => {
  const store = newStore();
  seedFamily(store);
  const verifyChat = vi.fn(testVerifier);
  const { request, answer, release } = setup(store, verifyChat);
  const created = await request('POST', '/api/chats', 'ada', {});
  const url = created.headers.location!;

  answer.mockRejectedValueOnce(new AgentError('MODEL_UNAVAILABLE'));
  const failed = await request('POST', `${url}/messages`, 'ada', { message: 'Riprova' });
  expect(failed.statusCode).toBe(503);
  expect((await request('GET', url, 'ada')).json().messages).toEqual([]);

  async function sendDuring(change: () => void | Promise<void>) {
    const started = Promise.withResolvers<void>();
    const pending = Promise.withResolvers<string>();
    answer.mockImplementationOnce(() => {
      started.resolve();
      return pending.promise;
    });
    const send = request('POST', `${url}/messages`, 'ada', { message: 'Risposta lenta' });
    try {
      await started.promise;
      await change();
    } finally {
      pending.resolve(chatAnswer);
    }
    return send;
  }
  const revoked = await sendDuring(() => {
    verifyChat.mockRejectedValueOnce(new AuthError('UNAUTHENTICATED'));
  });
  expect(revoked.statusCode).toBe(401);
  expect(revoked.json()).not.toHaveProperty('answer');
  expect((await request('GET', url, 'ada')).json().messages).toEqual([]);

  const deleted = await sendDuring(async () => {
    expect((await request('DELETE', url, 'ada')).statusCode).toBe(204);
  });
  expect(deleted.statusCode).toBe(404);
  expect(deleted.json()).not.toHaveProperty('answer');
  expect(release).toHaveBeenCalledTimes(3);
  expect(store.db.all(sql`SELECT id FROM chat_turns`)).toEqual([]);
});
