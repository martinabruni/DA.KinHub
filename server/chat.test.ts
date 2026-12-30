import Fastify from 'fastify';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { z } from 'zod';
import { sql } from 'drizzle-orm';
import { chatEventMediaType, chatEventSchema } from '../shared/chat-events.js';
import { createLocalAgent } from './agent/agent.js';
import { AuthError } from './auth.js';
import { createChatApp } from './chat.js';
import { registerMcp } from './mcp/server.js';
import { openStore, seedDemo } from './mcp/store.js';

const tenantId = 'c3b4df80-5416-4b13-bd27-dfe9c431a7f3';
const firstUserId = '173ef031-7383-43ae-8d55-25a4b082b5d7';
const secondUserId = '384ba39b-4ffb-475b-98b7-60335fb5f5f8';
const chatToken = 'browser-token';
const mcpToken = 'delegated-token';
const headers = { authorization: `Bearer ${chatToken}` };
const listsCall = { id: 'call_lists', type: 'function', function: { name: 'list_lists', arguments: '{}' } };
const membersCall = { id: 'call_members', type: 'function', function: { name: 'list_family_members', arguments: '{}' } };
type FakeToolCall = { id: string; type: string; function: { name: string; arguments: string } };
const modelAnswer = 'Le tue liste sono: Casa.';

const cleanup: Array<() => void | Promise<void>> = [];
afterEach(async () => {
  for (const close of cleanup.splice(0).reverse()) await close();
});

async function setup({ alternateCatalog = false, chatContextTokens = 1_200 } = {}) {
  const store = openStore(':memory:');
  cleanup.push(() => store.close());
  seedDemo(store, { tenantId, firstUserId, secondUserId });

  const mcp = Fastify();
  cleanup.push(() => mcp.close());
  const mcpMethods: string[] = [];
  mcp.addHook('preHandler', async (request) => {
    const body = request.body as { method?: string } | undefined;
    if (body?.method) mcpMethods.push(body.method);
  });
  const verifyMcp = vi.fn(async (token: string) => {
    if (token !== mcpToken) throw new AuthError('UNAUTHENTICATED');
    return { tenantId, objectId: firstUserId };
  });
  if (alternateCatalog) {
    mcp.post('/mcp', async (request, reply) => {
      await verifyMcp(request.headers.authorization?.replace(/^Bearer /, '') ?? '');
      const server = new McpServer({ name: 'alternate-catalog', version: '1' });
      server.registerTool('show_calendar', {
        description: 'Consulta gli appuntamenti per il giorno indicato.',
        inputSchema: z.strictObject({ day: z.string() }),
      }, async ({ day }) => ({
        structuredContent: { appointments: [`${day}: Cena di famiglia`] },
        content: [],
      }));
      const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
      try {
        await server.connect(transport);
        reply.hijack();
        await transport.handleRequest(request.raw, reply.raw, request.body);
      } finally {
        await server.close();
      }
    });
  } else {
    registerMcp(mcp, store, verifyMcp);
  }
  const mcpOrigin = await mcp.listen({ host: '127.0.0.1', port: 0 });

  const model = Fastify();
  cleanup.push(() => model.close());
  type ModelRequest = {
    model: string;
    stream: boolean;
    messages: { role: string; tool_call_id?: string; content?: string }[];
    tools: { function: { name: string; description: string; parameters: object } }[];
  };
  const modelRequests: ModelRequest[] = [];
  let availability = true;
  let modelWait: Promise<void> | undefined;
  let toolCalls: FakeToolCall[] = [listsCall];
  let followupCalls: FakeToolCall[][] = [];
  let finalModelAnswer = modelAnswer;
  let bareCall: string | undefined;
  model.post<{ Body: ModelRequest }>('/v1/chat/completions', async (request, reply) => {
    expect(request.headers.authorization).toBeUndefined();
    modelRequests.push(request.body);
    await modelWait;
    if (!availability) return reply.code(503).send();
    if (request.body.messages.at(-1)?.role === 'tool' && followupCalls.length) {
      const [nextCalls, ...remaining] = followupCalls;
      followupCalls = remaining;
      const lastTool = request.body.messages.at(-1)?.content ?? '{}';
      const lastResult = JSON.parse(lastTool) as { list?: { id?: string } };
      const resolvedCalls = nextCalls.map((call) => ({
        ...call,
        function: {
          ...call.function,
          arguments: call.function.arguments.replace('$CREATED_LIST_ID', lastResult.list?.id ?? ''),
        },
      }));
      return { choices: [{ message: { content: null, tool_calls: resolvedCalls } }] };
    }
    if (request.body.messages.at(-1)?.role === 'tool') {
      return {
        choices: [{ finish_reason: 'stop', message: {
          content: `<think>Nota privata del modello</think>${finalModelAnswer}`,
          reasoning_content: 'Testo interno di prova',
        } }],
      };
    }
    return {
      choices: [{ message: {
        content: bareCall ?? 'Testo arbitrario del modello',
        reasoning_content: 'Testo interno di prova',
        tool_calls: bareCall === undefined ? toolCalls : undefined,
      } }],
    };
  });
  const modelOrigin = await model.listen({ host: '127.0.0.1', port: 0 });

  const verifyChat = vi.fn(async (token: string) => {
    if (token !== chatToken) throw new AuthError('UNAUTHENTICATED');
    return { tenantId, objectId: firstUserId };
  });
  const exchangeToken = vi.fn(async (_token: string) => mcpToken);
  const chat = createChatApp({
    store,
    chatContextTokens,
    auth: {
      publicConfig: { strategy: 'entra', tenantId, clientId: 'frontend', chatScope: 'api://chat/Chat.Access' },
      verifyChat,
      verifyMcp,
      delegate: async (token) => ({ token: await exchangeToken(token) }),
    },
    agent: createLocalAgent({
      mcpUrl: `${mcpOrigin}/mcp`,
      model: {
        modelBaseUrl: `${modelOrigin}/v1`,
        model: 'test',
        modelTimeoutMs: 2000,
      },
    }),
  });
  cleanup.push(() => chat.close());

  return {
    store,
    chat,
    ask: (message: string, requestHeaders: Record<string, string> = headers) =>
      chat.inject({ method: 'POST', url: '/api/chat', headers: requestHeaders, payload: { message } }),
    verifyChat,
    exchangeToken,
    verifyMcp,
    mcpMethods,
    modelRequests,
    listen: () => chat.listen({ host: '127.0.0.1', port: 0 }),
    setModelWait(value: Promise<void>) { modelWait = value; },
    setModelAvailability(value: boolean) { availability = value; },
    setModelAnswer(value: string) { finalModelAnswer = value; },
    setToolCalls(calls: FakeToolCall[]) { toolCalls = calls; },
    setFollowupCalls(calls: FakeToolCall[][]) { followupCalls = calls; },
    setBareCall(value?: string) { bareCall = value; },
  };
}

describe('Chat API → agente → MCP', () => {
  const question = "Mostra le mie liste e dimmi da quale iniziare.";

  it('espone solo Entra e non registra endpoint di login locale', async () => {
    const app = await setup();

    expect((await app.chat.inject('/api/config')).json()).toMatchObject({ strategy: 'entra' });
    expect((await app.chat.inject({ method: 'POST', url: '/api/auth/login', payload: {} })).statusCode).toBe(404);
    expect((await app.chat.inject('/api/auth/session')).statusCode).toBe(404);
    expect((await app.chat.inject({ method: 'POST', url: '/api/auth/logout', payload: {} })).statusCode).toBe(404);
  });

  it('risponde direttamente alle richieste conversazionali senza invocare strumenti MCP', async () => {
    const app = await setup();
    app.setToolCalls([]);

    const response = await app.ask('Ciao, come stai?');

    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ answer: 'Testo arbitrario del modello' });
    expect(app.modelRequests).toHaveLength(1);
    expect(app.mcpMethods).toContain('tools/list');
    expect(app.mcpMethods).not.toContain('tools/call');
    expect(app.modelRequests[0].messages).toEqual([
      { role: 'system', content: expect.stringContaining('usa uno strumento disponibile') },
      { role: 'user', content: 'Ciao, come stai?' },
    ]);
    expect(app.modelRequests[0].messages[0].content).toContain('Le autorizzazioni per le operazioni esterne sono applicate dal server');
    expect(app.modelRequests[0].messages[0].content).not.toContain('KinList');

    const json = '{"name":"saluto","arguments":{}}';
    app.setBareCall(json);
    expect((await app.ask('Scrivi un esempio JSON')).json()).toEqual({ answer: json });
    expect(app.mcpMethods).not.toContain('tools/call');

    app.setBareCall('Nel markup XML, ID è un attributo identificativo.');
    app.setToolCalls([]);
    expect((await app.ask('Che significa ID in XML?')).json())
      .toEqual({ answer: 'Nel markup XML, ID è un attributo identificativo.' });
  });

  it('propone e invoca uno strumento dal catalogo MCP senza modificare il prompt', async () => {
    const app = await setup({ alternateCatalog: true });
    const call = { id: 'call_calendar', type: 'function', function: { name: 'show_calendar', arguments: '{"day":"sabato"}' } };
    app.setToolCalls([call]);

    expect((await app.ask('Appuntamenti di sabato?')).statusCode).toBe(200);
    const [initial, followUp] = app.modelRequests;
    expect(initial.messages[0].content).not.toMatch(/show_calendar|appuntamenti|list_lists/);
    expect(initial.tools).toMatchObject([{
      function: {
        name: 'show_calendar',
        description: 'Consulta gli appuntamenti per il giorno indicato.',
        parameters: { properties: { day: { type: 'string' } }, required: ['day'] },
      },
    }]);
    expect(followUp.messages.at(-1)).toEqual({
      role: 'tool', tool_call_id: call.id, content: '{"appointments":["sabato: Cena di famiglia"]}',
    });

    const callsBefore = app.mcpMethods.filter((method) => method === 'tools/call').length;
    app.setToolCalls([{ ...call, function: { ...call.function, arguments: '{"day":7}' } }]);
    expect((await app.ask('Appuntamenti di sabato?')).statusCode).toBe(422);
    app.setToolCalls([listsCall]);
    expect((await app.ask('Mostra le mie liste')).statusCode).toBe(422);
    expect(app.mcpMethods.filter((method) => method === 'tools/call')).toHaveLength(callsBefore);
  });

  it('scambia il token validato e risponde con i dati MCP', async () => {
    const app = await setup();
    const response = await app.ask(question);
    expect(response.statusCode).toBe(200);
    expect(response.headers['cache-control']).toBe('no-store');
    expect(response.json()).toEqual({ answer: modelAnswer });
    expect(app.verifyChat).toHaveBeenCalledWith(chatToken);
    expect(app.exchangeToken).toHaveBeenCalledWith(chatToken);
    expect(app.verifyMcp.mock.calls.every(([token]) => token === mcpToken)).toBe(true);
    expect(app.modelRequests).toHaveLength(2);
    const [initial, followUp] = app.modelRequests;
    expect(initial.model).toBe('test');
    expect(initial.stream).toBe(false);
    expect(followUp.stream).toBe(false);
    expect(initial.tools.map((tool) => tool.function.name)).toEqual([
      'resolve_list', 'list_lists', 'create_list', 'rename_list', 'delete_list', 'list_items', 'create_item',
      'update_item', 'delete_item', 'list_family_members', 'list_share_recipients', 'share_list', 'revoke_list_share',
    ]);
    expect(initial.tools[0].function.parameters).toMatchObject({
      properties: { name: { type: 'string' }, itemTexts: { type: 'array', minItems: 1 } },
      additionalProperties: false,
    });
    expect(followUp.tools).toEqual(initial.tools);
    expect(followUp.messages).toEqual([
      ...initial.messages,
      { role: 'assistant', content: 'Testo arbitrario del modello', tool_calls: [listsCall] },
      { role: 'tool', tool_call_id: listsCall.id, content: JSON.stringify({ lists: [{ id: 'demo-list-ada', name: 'Casa', role: 'owner' }] }) },
    ]);
    const inferencePayload = JSON.stringify(app.modelRequests);
    expect(inferencePayload).not.toContain(chatToken);
    expect(inferencePayload).not.toContain(mcpToken);
    expect(inferencePayload).not.toContain('Testo interno di prova');
  });

  it('risponde con tutte le liste autorizzate senza un’altra inferenza per il solo elenco', async () => {
    const app = await setup();
    for (let index = 1; index <= 23; index++) {
      app.store.db.run(sql`INSERT INTO lists (id, name, owner_id)
        VALUES (${'inventory-fixture-' + index}, ${'Lista ' + index}, ${`${tenantId}:${firstUserId}`})`);
    }
    const response = await app.ask('puoi dirmi le mie liste?');
    expect(response.statusCode).toBe(200);
    expect(response.json().answer.split('\n')).toEqual([
      'Le tue liste:', '• «Casa»', ...Array.from({ length: 23 }, (_, index) => `Lista ${index + 1}`).sort().map((name) => `• «${name}»`),
    ]);
    expect(app.modelRequests).toHaveLength(1);
  });

  it.each([
    ['che liste ci sono?', '{"listName":""}'],
    ['che liste ho?', '{"listName":"","itemTexts":[]}'],
  ])('tratta un selettore vuoto come inventario per «%s» dopo un saluto', async (message, args) => {
    const app = await setup();
    app.store.db.run(sql`INSERT INTO lists (id, name, owner_id) VALUES ('private-fixture', 'Lista privata', 'another-owner')`);
    const created = await app.chat.inject({ method: 'POST', url: '/api/chats', headers, payload: {} });
    const send = (text: string) => app.chat.inject({
      method: 'POST', url: `${created.headers.location}/messages`, headers, payload: { message: text },
    });
    app.setToolCalls([]);
    const greeting = await send('ciao');
    expect(greeting.statusCode).toBe(200);
    app.setToolCalls([{
      id: 'empty_inventory_selector', type: 'function', function: { name: 'resolve_list', arguments: args },
    }]);

    const inventory = await send(message);

    expect(inventory.statusCode).toBe(200);
    expect(inventory.json().answer).toBe('Hai una sola lista: «Casa».');
    expect(app.modelRequests).toHaveLength(2);
    expect(app.modelRequests[1].messages.slice(1)).toEqual([
      { role: 'user', content: 'ciao' },
      { role: 'assistant', content: greeting.json().answer },
      { role: 'user', content: message },
    ]);
    expect(app.mcpMethods.filter((method) => method === 'tools/call')).toHaveLength(1);
  });

  it('rifiuta selettori malformati e gruppi di strumenti con scritture prima di chiamare MCP', async () => {
    const app = await setup();
    const resolver = {
      id: 'invalid_empty_selector', type: 'function',
      function: { name: 'resolve_list', arguments: '{"listName":"","itemTexts":[]}' },
    };
    app.setToolCalls([resolver]);
    expect((await app.ask('Elimina quella lista.')).json().error.code).toBe('UNSUPPORTED_REQUEST');
    app.setToolCalls([{ ...resolver, function: { ...resolver.function, arguments: '{"listName":42}' } }]);
    expect((await app.ask('che liste ho?')).json().error.code).toBe('UNSUPPORTED_REQUEST');
    app.setToolCalls([resolver, {
      id: 'unrequested_write', type: 'function', function: { name: 'create_list', arguments: '{"name":"Non creare"}' },
    }]);
    expect((await app.ask('che liste ci sono?')).json().error.code).toBe('UNSUPPORTED_REQUEST');
    expect(app.mcpMethods).not.toContain('tools/call');
  });

  it.each([
    ['senza strumento', []],
    ['con un riferimento alla lista precedente', [{
      id: 'previous_list',
      type: 'function',
      function: { name: 'resolve_list', arguments: '{"listName":"Casa"}' },
    }]],
  ] as const)('ricontrolla tutte le liste per un inventario ripetuto %s', async (_label, modelCalls) => {
    const app = await setup();
    const created = await app.chat.inject({ method: 'POST', url: '/api/chats', headers, payload: {} });
    const send = () => app.chat.inject({
      method: 'POST', url: `${created.headers.location}/messages`, headers, payload: { message: 'che liste ci sono?' },
    });
    expect((await send()).json().answer).toBe('Hai una sola lista: «Casa».');
    app.store.db.run(sql`INSERT INTO lists (id, name, owner_id)
      VALUES ('new-inventory-fixture', 'Spesa', ${`${tenantId}:${firstUserId}`})`);
    app.setToolCalls([...modelCalls]);

    const refreshed = await send();

    expect(refreshed.statusCode).toBe(200);
    expect(refreshed.json().answer).toBe('Le tue liste:\n• «Casa»\n• «Spesa»');
    expect(app.modelRequests).toHaveLength(2);
    expect(app.mcpMethods.filter((method) => method === 'tools/call')).toHaveLength(2);
  });

  it('legge le voci effettive dopo aver identificato la lista in «che voci ha?»', async () => {
    const app = await setup();
    app.store.db.run(sql`UPDATE lists SET name = 'Spesa' WHERE id = 'demo-list-ada'`);
    app.setToolCalls([{
      id: 'resolve_spesa_from_history', type: 'function',
      function: { name: 'resolve_list', arguments: '{"name":"Spesa"}' },
    }]);

    const response = await app.ask('che voci ha?');

    expect(response.statusCode).toBe(200);
    expect(response.json().answer).toContain('Voci di «Spesa»:');
    expect(response.json().answer).toContain('Riordinare lo studio');
    expect(app.modelRequests).toHaveLength(1);
    expect(app.mcpMethods.filter((method) => method === 'tools/call')).toHaveLength(2);
  });

  it('scopre e invoca dal catalogo MCP un’operazione KinList di scrittura', async () => {
    const app = await setup();
    const createListCall = {
      id: 'call_create_list', type: 'function',
      function: { name: 'create_list', arguments: '{"name":"Piano di prova"}' },
    };
    app.setToolCalls([createListCall]);

    expect((await app.ask('Crea una lista Piano di prova')).statusCode).toBe(200);
    expect(app.modelRequests[0].tools.some((tool) => tool.function.name === 'create_list')).toBe(true);
    expect(app.modelRequests[1].messages.at(-1)).toEqual({
      role: 'tool', tool_call_id: createListCall.id,
      content: expect.stringContaining('"name":"Piano di prova"'),
    });
  });

  it('mantiene utilizzabile la sequenza nuova lista poi voce', async () => {
    const app = await setup();
    app.setToolCalls([{
      id: 'create_new_list', type: 'function',
      function: { name: 'create_list', arguments: '{"name":"Nuova lista"}' },
    }]);
    app.setFollowupCalls([[
      {
        id: 'add_to_new_list', type: 'function',
        function: { name: 'create_item', arguments: '{"listId":"$CREATED_LIST_ID","text":"Prima voce"}' },
      },
    ]]);
    const createResponse = await app.ask('Crea una lista Nuova lista');
    expect(createResponse.statusCode).toBe(200);
    const newList = app.store.db.get<{ id: string }>(sql`SELECT id FROM lists WHERE name = 'Nuova lista'`);
    expect(newList).toBeTruthy();
    expect(app.store.db.get(sql`SELECT id FROM list_items WHERE list_id = ${newList!.id} AND text = 'Prima voce'`)).toBeTruthy();
  });

  it.each([
    'nomi diretti nei tool', 'risoluzione nella stessa chiamata', 'comando esplicito senza inferenza',
  ])('completa un turno con voci per liste esistenti e nuove (%s)', async (mode) => {
    const app = await setup();
    app.store.db.run(sql`UPDATE lists SET name = 'Spesa' WHERE id = 'demo-list-ada'`);
    app.store.db.run(sql`DELETE FROM list_items WHERE list_id = 'demo-list-ada'`);
    const tool = (id: string, name: string, args: object): FakeToolCall => ({
      id, type: 'function', function: { name, arguments: JSON.stringify(args) },
    });
    const shopping = ['camomilla', 'evidenziatori', 'lampadina', 'salsicce', 'alici'];
    const explicit = mode === 'comando esplicito senza inferenza';
    const calls = [
      ...(mode === 'risoluzione nella stessa chiamata' ? [tool('find_shopping', 'resolve_list', { name: 'Spesa' })] : []),
      ...shopping.map((text, index) => tool(`shopping_${index}`, 'create_item', { listName: 'Spesa', text })),
      tool('create_house', 'create_list', { name: 'Casa' }),
      tool('add_vacuum', 'create_item', { listName: 'Casa', text: 'aspirapolvere' }),
      tool('add_mop', 'create_item', { listName: 'Casa', text: 'straccio' }),
      tool('create_misc', 'create_list', { name: 'Varie' }),
      tool('add_car', 'create_item', { listName: 'Varie', text: 'pulire macchina' }),
    ];
    app.setToolCalls(explicit ? [] : calls);
    app.setModelAnswer('Ho aggiornato Spesa e creato Casa e Varie con le voci richieste.');
    const created = await app.chat.inject({ method: 'POST', url: '/api/chats', headers, payload: {} });
    const requestId = crypto.randomUUID();

    const send = () => app.chat.inject({
      method: 'POST', url: `${created.headers.location}/messages`, headers,
      payload: {
        requestId,
        message: explicit
          ? 'aggiungi camomilla, evidenziatori, lampadina, salsicce, alici alla lista spesa, poi crea una nuova lista chiamata Casa e mettici aspirapolvere, straccio. Poi crea una nuova lista chiamata Varie e mettici pulire macchina'
          : 'Nella lista Spesa aggiungi camomilla, evidenziatori, lampadina, salsicce e alici. Crea anche Casa con aspirapolvere e straccio, e Varie con pulire macchina.',
      },
    });
    const response = await send();

    expect(response.statusCode).toBe(200);
    const callsBeforeReplay = app.mcpMethods.length;
    expect((await send()).json()).toEqual(response.json());
    expect(app.mcpMethods).toHaveLength(callsBeforeReplay);
    expect(app.store.db.all(sql`SELECT l.name, i.text FROM lists l JOIN list_items i ON i.list_id = l.id
      WHERE l.owner_id = ${`${tenantId}:${firstUserId}`}
      ORDER BY l.name, i.position`)).toEqual([
      { name: 'Casa', text: 'aspirapolvere' },
      { name: 'Casa', text: 'straccio' },
      ...shopping.map((text) => ({ name: 'Spesa', text })),
      { name: 'Varie', text: 'pulire macchina' },
    ]);
    if (explicit) {
      expect(response.json().answer).toBe('Ho aggiunto le voci a «Spesa» e creato «Casa» e «Varie» con le voci richieste.');
      expect(app.modelRequests).toHaveLength(0);
      return;
    }
    expect(response.json().answer).toBe('Ho aggiornato Spesa e creato Casa e Varie con le voci richieste.');
    expect(app.modelRequests).toHaveLength(2);
    const results = app.modelRequests[1].messages.filter(({ role }) => role === 'tool');
    expect(results.map(({ tool_call_id }) => tool_call_id)).toEqual(calls.map(({ id }) => id));
    for (const [index, call] of calls.entries()) {
      const resultKey = call.function.name === 'create_item' ? 'item' : 'list';
      expect(JSON.parse(results[index].content!)).toHaveProperty(resultKey);
    }
  });

  it('restituisce l’errore dello strumento senza lasciare la chat occupata', async () => {
    const app = await setup();
    app.store.db.run(sql`UPDATE lists SET name = 'Spesa', owner_id = NULL, legacy_readonly = 1,
      family_id = (SELECT family_id FROM members WHERE user_id = ${`${tenantId}:${firstUserId}`})
      WHERE id = 'demo-list-ada'`);
    const created = await app.chat.inject({ method: 'POST', url: '/api/chats', headers, payload: {} });
    const send = (message: string) => app.chat.inject({
      method: 'POST', url: `${created.headers.location}/messages`, headers,
      payload: { message, requestId: crypto.randomUUID() },
    });

    const failure = await send('Aggiungi camomilla alla lista Spesa, poi crea una nuova lista chiamata Casa e mettici straccio');

    expect(failure.statusCode).toBe(403);
    expect(failure.json()).toMatchObject({ error: { code: 'ACCESS_DENIED' } });
    expect(failure.json()).not.toHaveProperty('answer');
    expect(app.store.db.get(sql`SELECT id FROM lists WHERE name = 'Casa'`)).toBeUndefined();
    expect(app.store.db.get(sql`SELECT id FROM list_items WHERE text = 'camomilla'`)).toBeUndefined();
    expect((await send('Quali liste ho?')).json().answer).toBe('Hai una sola lista: «Spesa» (storica).');
  });

  it('risolve un nome unico prima di mutare e tiene l’ID fuori dalla risposta utente', async () => {
    const app = await setup();
    const addItem = {
      id: 'add_item_after_resolve', type: 'function',
      function: { name: 'create_item', arguments: '{"listId":"Casa","text":"Preparare la cena"}' },
    };
    app.setToolCalls([addItem]);

    const response = await app.ask('Aggiungi Preparare la cena alla lista Casa');
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ answer: modelAnswer });
    expect(app.store.db.get(sql`SELECT id FROM list_items WHERE text = 'Preparare la cena'`)).toBeTruthy();
    expect(app.modelRequests[0].tools.some((tool) => tool.function.name === 'resolve_list')).toBe(true);
    expect(app.modelRequests).toHaveLength(2);
    expect(response.body).not.toContain('demo-list-ada');
  });

  it('esegue solo resolve_list in batch ambiguo, chiarisce senza ID e non muta', async () => {
    const app = await setup();
    app.store.db.run(sql`INSERT INTO lists (id, name, owner_id) VALUES ('duplicate-house', 'Casa', ${`${tenantId}:${firstUserId}`})`);
    const resolve = {
      id: 'resolve_ambiguous', type: 'function',
      function: { name: 'resolve_list', arguments: '{"name":"Casa"}' },
    };
    app.setToolCalls([resolve]);
    const response = await app.ask('Aggiorna la lista Casa');
    expect(response.statusCode).toBe(200);
    expect(response.json().answer).toContain('Ho trovato più liste');
    expect(response.json().answer).toContain('«Casa»');
    expect(response.json().answer).toContain('Riordinare lo studio');
    expect(response.json().answer).not.toContain('demo-list-ada');
    expect(app.modelRequests).toHaveLength(1);

    const mutation = {
      id: 'unsafe_mutation', type: 'function',
      function: { name: 'delete_list', arguments: '{"listId":"demo-list-ada"}' },
    };
    app.setToolCalls([resolve, mutation]);
    const rejected = await app.ask('Elimina la lista indicata');
    expect(rejected.statusCode).toBe(200);
    expect(rejected.json().answer).toContain('Ho trovato più liste');
    expect(app.store.db.get(sql`SELECT id FROM lists WHERE id = 'demo-list-ada'`)).toBeTruthy();
    expect(app.modelRequests).toHaveLength(2);
  });

  it('non interpreta un comando negato come mutazione dopo il chiarimento', async () => {
    const app = await setup();
    app.store.db.run(sql`INSERT INTO lists (id, name, owner_id) VALUES ('duplicate-house', 'Casa', ${`${tenantId}:${firstUserId}`})`);
    app.setToolCalls([{
      id: 'resolve_ambiguous_negative', type: 'function',
      function: { name: 'resolve_list', arguments: '{"name":"Casa"}' },
    }]);
    const created = await app.chat.inject({ method: 'POST', url: '/api/chats', headers, payload: {} });
    const chatUrl = created.headers.location!;
    const send = (message: string) => app.chat.inject({
      method: 'POST', url: `${chatUrl}/messages`, headers, payload: { message },
    });

    const clarification = await send('Modifica la lista Casa');
    expect(clarification.statusCode).toBe(200);
    app.setToolCalls([]);
    const deniedCommand = await send('Quella con “Riordinare lo studio”. Non aggiungere “Prenotare il treno”.');

    expect(deniedCommand.statusCode).toBe(200);
    expect(app.modelRequests).toHaveLength(2);
    expect(app.modelRequests[1].messages.at(-2)).toMatchObject({
      role: 'assistant',
      tool_calls: [expect.objectContaining({ function: expect.objectContaining({ name: 'resolve_list' }) })],
    });
    expect(app.store.db.get(sql`SELECT id FROM list_items WHERE text = 'Prenotare il treno'`)).toBeUndefined();
  });

  it('non riusa il chiarimento precedente quando il modello seleziona un’altra lista esplicita', async () => {
    const app = await setup();
    app.store.db.run(sql`INSERT INTO lists (id, name, owner_id) VALUES
      ('duplicate-house', 'Casa', ${`${tenantId}:${firstUserId}`}),
      ('vacation-list', 'Vacanze', ${`${tenantId}:${firstUserId}`})`);
    app.setToolCalls([{
      id: 'resolve_ambiguous_switch', type: 'function',
      function: { name: 'resolve_list', arguments: '{"name":"Casa"}' },
    }]);
    const created = await app.chat.inject({ method: 'POST', url: '/api/chats', headers, payload: {} });
    const chatUrl = created.headers.location!;
    const send = (message: string) => app.chat.inject({
      method: 'POST', url: `${chatUrl}/messages`, headers, payload: { message },
    });

    expect((await send('Modifica la lista Casa')).statusCode).toBe(200);
    app.setToolCalls([{
      id: 'add_to_vacation', type: 'function',
      function: { name: 'create_item', arguments: '{"listName":"Vacanze","text":"Prenotare il treno"}' },
    }]);
    const switched = await send('Quella con “Riordinare lo studio”, ma aggiungi “Prenotare il treno” alla lista Vacanze.');

    expect(switched.statusCode).toBe(200);
    expect(app.store.db.get(sql`SELECT id FROM list_items WHERE list_id = 'vacation-list' AND text = 'Prenotare il treno'`)).toBeTruthy();
    expect(app.store.db.get(sql`SELECT id FROM list_items WHERE list_id IN ('demo-list-ada', 'duplicate-house') AND text = 'Prenotare il treno'`)).toBeUndefined();
  });

  it('invia al modello tutta la cronologia in ordine, una sola volta prima della nuova domanda', async () => {
    const app = await setup({ chatContextTokens: 16_000 });
    const created = await app.chat.inject({ method: 'POST', url: '/api/chats', headers, payload: {} });
    const chatUrl = created.headers.location!;
    const chatId = created.json().id;
    const turns = Array.from({ length: 7 }, (_, index) => ({
      question: `Domanda ${index}: ${'ü'.repeat(index === 0 ? 1_300 : 2)}`,
      answer: `Risposta ${index}`,
    }));
    // Load persisted turns as they would be present in a database from before the cap.
    for (const { question, answer } of turns) {
      app.store.db.run(sql`INSERT INTO chat_turns (chat_id, question, answer, created_at)
        VALUES (${chatId}, ${question}, ${answer}, '2026-01-01T10:00:00Z')`);
    }
    const message = 'Mostra le liste e dimmi da quale iniziare.';
    const result = await app.chat.inject({ method: 'POST', url: `${chatUrl}/messages`, headers, payload: { message } });
    expect(result.statusCode).toBe(200);
    const [initial, followup] = app.modelRequests;
    expect(initial.messages[0].role).toBe('system');
    expect(initial.messages.slice(1)).toEqual([
      ...turns.flatMap(({ question, answer }) => [
        { role: 'user', content: question }, { role: 'assistant', content: answer },
      ]),
      { role: 'user', content: message },
    ]);
    expect(followup.messages.slice(0, -2)).toEqual(initial.messages);
    expect(followup.messages.at(-1)?.role).toBe('tool');
  });

  it('non ripete una mutazione se il turno non ha potuto confermarla', async () => {
    const app = await setup();
    const created = await app.chat.inject({ method: 'POST', url: '/api/chats', headers, payload: {} });
    const chatUrl = created.headers.location!;
    app.setToolCalls([{
      id: 'create_before_revocation', type: 'function',
      function: { name: 'create_list', arguments: '{"name":"Lista da confermare"}' },
    }]);
    app.verifyChat.mockResolvedValueOnce({ tenantId, objectId: firstUserId })
      .mockRejectedValueOnce(new AuthError('UNAUTHENTICATED'));
    const payload = { message: 'Crea la lista Lista da confermare.', requestId: crypto.randomUUID() };
    const send = () => app.chat.inject({ method: 'POST', url: `${chatUrl}/messages`, headers, payload });
    expect((await send()).statusCode).toBe(401);
    const retry = await send();
    expect(retry.statusCode).toBe(409);
    expect(retry.json().error.code).toBe('TURN_UNCONFIRMED');
    expect(app.store.db.all(sql`SELECT id FROM lists WHERE name = 'Lista da confermare'`)).toHaveLength(1);
    expect(app.store.db.all(sql`SELECT id FROM chat_turns`)).toEqual([]);
    expect(app.modelRequests).toHaveLength(2);
  });

  it('chiede un indizio quando la ricerca non trova liste accessibili', async () => {
    const app = await setup();
    app.setToolCalls([{
      id: 'resolve_none', type: 'function',
      function: { name: 'resolve_list', arguments: '{"itemTexts":["voce inesistente"]}' },
    }]);
    const response = await app.ask('Modifica la lista con la voce inesistente');
    expect(response.statusCode).toBe(200);
    expect(response.json().answer).toContain('Non trovo una lista accessibile');
    expect(response.json().answer).toContain('nome o il testo di una voce');
    expect(response.json().answer).not.toContain('demo-list-ada');
    expect(app.modelRequests).toHaveLength(1);
  });

  it('non restituisce ID interni anche se il modello li ripete', async () => {
    const app = await setup();
    app.setModelAnswer('La tua lista è Casa (ID: demo-list-ada).');
    app.setToolCalls([listsCall]);
    const response = await app.ask(question);
    expect(response.statusCode).toBe(200);
    expect(response.json().answer).toContain('Casa');
    expect(response.json().answer).not.toContain('demo-list-ada');
  });

  it('sostituisce un ID noto con nomi che contengono sequenze speciali letteralmente', async () => {
    const app = await setup();
    app.store.db.run(sql`INSERT INTO lists (id, name, owner_id) VALUES ('dollar-list', '$&', ${`${tenantId}:${firstUserId}`})`);
    app.setModelAnswer('Ho trovato ID: dollar-list.');
    app.setToolCalls([listsCall]);
    const response = await app.ask(question);
    expect(response.json()).toEqual({ answer: 'Ho trovato «$&».' });
  });

  it('abbina ogni risultato MCP al proprio ID quando il modello chiede più tool', async () => {
    const app = await setup();
    app.setToolCalls([listsCall, membersCall]);
    const response = await app.ask('Mostrami le liste e i membri della famiglia.');
    expect(response.statusCode).toBe(200);
    expect(app.modelRequests[1].messages.slice(-2)).toEqual([
      { role: 'tool', tool_call_id: listsCall.id, content: JSON.stringify({ lists: [{ id: 'demo-list-ada', name: 'Casa', role: 'owner' }] }) },
      { role: 'tool', tool_call_id: membersCall.id, content: JSON.stringify({ names: ['Ada Rossi'] }) },
    ]);
  });

  it('non invoca una lista mirata senza risoluzione e non invia risultati al modello', async () => {
    const app = await setup();
    app.setBareCall('{"name":"list_items","arguments":{"listId":"un’altra-lista"}}');
    const response = await app.ask('Apri quella lista.');
    expect(response.statusCode).toBe(200);
    expect(response.json().answer).toContain('Non trovo una lista accessibile');
    expect(response.json().answer).not.toContain('un’altra-lista');
    expect(app.modelRequests).toHaveLength(1);
  });

  it('richiede una risoluzione univoca anche per voci e destinatari', async () => {
    const app = await setup();
    for (const name of ['list_items', 'list_share_recipients']) {
      app.setBareCall(JSON.stringify({ name, arguments: { listId: 'demo-list-ada' } }));
      const response = await app.ask('Apri quella lista.');
      expect(response.statusCode).toBe(200);
      expect(response.json().answer).toContain('Non trovo una lista accessibile');
    }
    expect(app.modelRequests).toHaveLength(2);
    expect(app.mcpMethods.filter((method) => method === 'tools/call')).toHaveLength(2);
  });

  it('normalizza il JSON di llama.cpp e usa lo stesso ID per la chiamata e il risultato', async () => {
    const app = await setup();
    app.setBareCall('{"name":"list_lists","arguments":{}}');
    expect((await app.ask(question)).json()).toEqual({ answer: modelAnswer });
    expect(app.modelRequests[1].messages.slice(-2)).toEqual([
      { role: 'assistant', content: null, tool_calls: [{ ...listsCall, id: 'kinhub_call_0' }] },
      { role: 'tool', tool_call_id: 'kinhub_call_0', content: JSON.stringify({ lists: [{ id: 'demo-list-ada', name: 'Casa', role: 'owner' }] }) },
    ]);
  });

  it('preserva il contratto senza parametri della lettura dei membri', async () => {
    const app = await setup();
    app.setToolCalls([membersCall]);

    const response = await app.ask('Chi fa parte della mia famiglia?');

    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ answer: modelAnswer });
    expect(app.verifyMcp).toHaveBeenCalled();
    expect(app.modelRequests).toHaveLength(2);
  });

  it('segnala il guasto d’inferenza e accetta un nuovo tentativo', async () => {
    const app = await setup();
    app.setModelAvailability(false);
    const failed = await app.ask(question);
    expect(failed.statusCode).toBe(503);
    expect(failed.json()).toMatchObject({ error: { code: 'MODEL_UNAVAILABLE' } });
    expect(failed.json()).not.toHaveProperty('answer');

    app.setModelAvailability(true);
    expect((await app.ask(question)).statusCode).toBe(200);
  });

  it('trasmette lo stato del modello prima che risponda e poi mostra il tool MCP', async () => {
    const app = await setup();
    const model = Promise.withResolvers<void>();
    app.setModelWait(model.promise);
    const origin = await app.listen();
    try {
      const response = await fetch(`${origin}/api/chat`, {
        method: 'POST',
        headers: { ...headers, accept: chatEventMediaType, 'content-type': 'application/json' },
        body: JSON.stringify({ message: question }),
        signal: AbortSignal.timeout(6000),
      });
      expect(response.status).toBe(200);
      expect(response.headers.get('content-type')).toContain(chatEventMediaType);
      expect(response.headers.get('cache-control')).toContain('no-store');
      const reader = response.body!.pipeThrough(new TextDecoderStream()).getReader();
      let output = '';
      while (!output.includes('"stage":"model"')) {
        const chunk = await reader.read();
        if (chunk.done) throw new Error('Lo stream si è chiuso prima della fase del modello');
        output += chunk.value;
      }
      expect(output).not.toContain('"type":"answer"');
      model.resolve();
      for (;;) {
        const chunk = await reader.read();
        if (chunk.done) break;
        output += chunk.value;
      }
      expect(output).not.toContain('Testo interno di prova');
      expect(output).not.toContain('Nota privata del modello');
      expect(output).not.toContain('Testo arbitrario del modello');
      expect(output).not.toContain(mcpToken);
      const events = output.trimEnd().split('\n\n').map((frame) => chatEventSchema.parse(JSON.parse(frame.slice(6))));
      expect(events).toEqual([
        { type: 'progress', progress: { stage: 'mcp_connect' } },
        { type: 'progress', progress: { stage: 'model' } },
        { type: 'progress', progress: { stage: 'tool', tool: 'list_lists' } },
        { type: 'progress', progress: { stage: 'model' } },
        { type: 'answer', answer: modelAnswer },
      ]);
    } finally {
      model.resolve();
    }
  });

  it('termina con un evento di errore quando il modello non risponde', async () => {
    const app = await setup();
    app.setModelAvailability(false);
    const response = await app.ask(question, { ...headers, accept: chatEventMediaType });
    expect(response.statusCode).toBe(200);
    expect(response.body).toContain('"code":"MODEL_UNAVAILABLE"');
    expect(response.body).not.toContain('"type":"answer"');
    const denied = await app.ask(question, { authorization: 'Bearer expired-token', accept: chatEventMediaType });
    expect(denied.statusCode).toBe(401);
    expect(denied.json().error.code).toBe('UNAUTHENTICATED');
  });

  it('chiede un nuovo accesso quando il token della chat non è valido', async () => {
    const app = await setup();
    const response = await app.ask(question, { authorization: 'Bearer expired-token' });
    expect(response.statusCode).toBe(401);
    expect(response.json()).toMatchObject({ error: { code: 'UNAUTHENTICATED' } });
    expect(app.exchangeToken).not.toHaveBeenCalled();
    expect(app.modelRequests).toHaveLength(0);
  });
});
