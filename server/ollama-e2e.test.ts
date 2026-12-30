import Fastify from 'fastify'
import { afterEach, expect, it } from 'vitest'
import { sql } from 'drizzle-orm'
import { createLocalAgent } from './agent/agent.js'
import { createChatApp } from './chat.js'
import { registerMcp } from './mcp/server.js'
import { openStore } from './mcp/store.js'

const tenantId = 'c3b4df80-5416-4b13-bd27-dfe9c431a7f3'
const objectId = '173ef031-7383-43ae-8d55-25a4b082b5d7'
const userId = `${tenantId}:${objectId}`
const servers: Array<ReturnType<typeof Fastify>> = []
const stores: Array<ReturnType<typeof openStore>> = []
afterEach(async () => {
  for (const server of servers.splice(0)) await server.close()
  for (const store of stores.splice(0)) store.close()
})

it.skipIf(process.env.KINHUB_OLLAMA_E2E !== '1')('Ollama e2e: chiarisce omonimia e poi aggiunge solo alla lista selezionata', async () => {
  const store = openStore(':memory:')
  stores.push(store)
  store.db.run(sql`INSERT INTO lists (id, name, owner_id) VALUES
    ('fixture-home-passport', 'Casa', ${userId}),
    ('fixture-home-keys', 'Casa', ${userId}),
    ('fixture-vacation', 'Vacanze', ${userId})`)
  store.db.run(sql`INSERT INTO list_items (id, list_id, text, position) VALUES
    ('fixture-home-item-1', 'fixture-home-passport', 'Portare passaporto', 1),
    ('fixture-home-item-2', 'fixture-home-passport', 'Comprare latte', 2),
    ('fixture-home-item-3', 'fixture-home-keys', 'Portare passaporto', 1),
    ('fixture-home-item-4', 'fixture-home-keys', 'Prendere chiavi', 2),
    ('fixture-vacation-item', 'fixture-vacation', 'Controllare prenotazione', 1)`)

  const mcp = Fastify({ logger: false })
  servers.push(mcp)
  const toolCalls: Array<{ name: string; arguments: Record<string, unknown> }> = []
  mcp.addHook('preHandler', async (request) => {
    const body = request.body as { method?: string; params?: { name?: string; arguments?: Record<string, unknown> } } | undefined
    if (body?.method === 'tools/call' && body.params?.name) {
      toolCalls.push({ name: body.params.name, arguments: body.params.arguments ?? {} })
    }
  })
  registerMcp(mcp, store, async (token) => {
    if (token !== 'ollama-e2e-token') throw new Error('bad fixture token')
    return { tenantId, objectId }
  })
  const mcpOrigin = await mcp.listen({ host: '127.0.0.1', port: 0 })
  const app = createChatApp({
    store,
    auth: {
      publicConfig: { strategy: 'entra', tenantId, clientId: 'fixture-client', chatScope: 'api://chat/Chat.Access' },
      verifyChat: async (token) => {
        if (token !== 'chat-fixture-token') throw new Error('bad chat token')
        return { tenantId, objectId }
      },
      verifyMcp: async (token) => {
        if (token !== 'ollama-e2e-token') throw new Error('bad mcp token')
        return { tenantId, objectId }
      },
      delegate: async () => ({ token: 'ollama-e2e-token' }),
    },
    agent: createLocalAgent({
      mcpUrl: `${mcpOrigin}/mcp`,
      model: { modelBaseUrl: 'http://127.0.0.1:11434/v1', model: 'qwen3:1.7b', modelTimeoutMs: 60_000 },
    }),
  })
  servers.push(app)
  const headers = { authorization: 'Bearer chat-fixture-token' }
  const created = await app.inject({ method: 'POST', url: '/api/chats', headers, payload: {} })
  expect(created.statusCode).toBe(201)
  const chatUrl = created.headers.location!
  const send = (message: string) => app.inject({
    method: 'POST', url: `${chatUrl}/messages`, headers, payload: { message },
  })

  const discovery = await send('Quali liste ho?')
  if (discovery.statusCode !== 200) throw new Error(JSON.stringify(discovery.json()))
  expect(discovery.statusCode).toBe(200)
  expect(discovery.json().answer).toContain('Casa')
  expect(discovery.json().answer).not.toMatch(/fixture-home|ID:/i)

  const first = await send('Aggiungi la voce “Prenotare il treno” alla lista Casa.')
  if (first.statusCode !== 200) throw new Error(JSON.stringify(first.json()))
  expect(first.statusCode).toBe(200)
  expect(first.json().answer, JSON.stringify(toolCalls)).toContain('più liste')
  expect(first.json().answer).not.toMatch(/fixture-home|ID:/i)
  expect(store.db.get(sql`SELECT id FROM list_items WHERE text = 'Prenotare il treno'`)).toBeUndefined()
  expect(store.db.get(sql`SELECT id FROM list_items WHERE list_id = 'fixture-home-passport' AND text = 'Portare passaporto'`)).toBeTruthy()
  expect(store.db.get(sql`SELECT id FROM list_items WHERE list_id = 'fixture-home-keys' AND text = 'Prendere chiavi'`)).toBeTruthy()

  const clarified = await send('Quella con “Prendere chiavi”. Aggiungi lì “Prenotare il treno”.')
  if (clarified.statusCode !== 200) throw new Error(JSON.stringify(clarified.json()))
  expect(clarified.statusCode).toBe(200)
  expect(clarified.json().answer).not.toMatch(/fixture-home|ID:/i)
  expect(store.db.get(sql`SELECT id FROM list_items WHERE list_id = 'fixture-home-keys' AND text = 'Prenotare il treno'`)).toBeTruthy()
  expect(store.db.get(sql`SELECT id FROM list_items WHERE list_id = 'fixture-home-passport' AND text = 'Prenotare il treno'`)).toBeUndefined()
  expect(toolCalls).toContainEqual({ name: 'resolve_list', arguments: { name: 'Casa' } })
  expect(toolCalls).toContainEqual({
    name: 'resolve_list', arguments: { name: 'Casa', itemTexts: ['Prendere chiavi'] },
  })
  expect(toolCalls).toContainEqual({
    name: 'create_item', arguments: { listId: 'fixture-home-keys', text: 'Prenotare il treno' },
  })

  const unique = await send('Mostra le voci della lista Vacanze.')
  if (unique.statusCode !== 200) throw new Error(JSON.stringify(unique.json()))
  expect(unique.statusCode).toBe(200)
  expect(unique.json().answer).not.toMatch(/fixture-vacation|ID:/i)
  expect(unique.json().answer, JSON.stringify(toolCalls)).toContain('Controllare prenotazione')
  expect(toolCalls).toContainEqual({ name: 'resolve_list', arguments: { name: 'Vacanze' } })
  expect(toolCalls).toContainEqual({ name: 'list_items', arguments: { listId: 'fixture-vacation' } })
}, 180_000)
