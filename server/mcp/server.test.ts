import { afterEach, describe, expect, it } from 'vitest'
import Fastify from 'fastify'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { DatabaseSync } from 'node:sqlite'
import { createHash } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { sql } from 'drizzle-orm'
import { openStore } from './store.js'
import { registerMcp } from './server.js'

const dirs: string[] = []
const servers: Array<ReturnType<typeof Fastify>> = []
const stores: Array<ReturnType<typeof openStore>> = []
const user = {
  owner: 'tenant:11111111-1111-4111-8111-111111111111',
  invited: 'tenant:22222222-2222-4222-8222-222222222222',
  member: 'tenant:33333333-3333-4333-8333-333333333333',
  outsider: 'tenant:44444444-4444-4444-8444-444444444444',
  solo: 'tenant:55555555-5555-4555-8555-555555555555',
} as const
const identity = (id: string) => {
  const [tenantId, objectId] = id.split(':')
  return { tenantId, objectId }
}

afterEach(async () => {
  for (const server of servers.splice(0)) await server.close()
  for (const store of stores.splice(0)) store.close()
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

async function setup() {
  const dir = mkdtempSync(join(tmpdir(), 'kinlist-mcp-'))
  dirs.push(dir)
  const store = openStore(join(dir, 'fixture.sqlite'))
  stores.push(store)
  store.db.run(sql`INSERT INTO families (id, name) VALUES ('family-a', 'Famiglia A'), ('family-b', 'Famiglia B')`)
  for (const [id, family, name] of [
    [user.owner, 'family-a', 'Owner'], [user.invited, 'family-a', 'Invitato'],
    [user.member, 'family-a', 'Membro'], [user.outsider, 'family-b', 'Esterno'],
  ]) store.db.run(sql`INSERT INTO members (family_id, user_id, name) VALUES (${family}, ${id}, ${name})`)
  const app = Fastify({ logger: false })
  servers.push(app)
  registerMcp(app, store, async (token) => {
    const id = token.slice('fixture_'.length).replace('_', ':')
    if (!Object.values(user).includes(id as typeof user[keyof typeof user])) throw new Error('invalid fixture token')
    return identity(id)
  })
  const address = await app.listen({ host: '127.0.0.1', port: 0 })
  const call = async (id: string, name: string, args: Record<string, unknown> = {}) => {
    const client = new Client({ name: 'kinlist-test', version: '1' })
    await client.connect(new StreamableHTTPClientTransport(new URL(`${address}/mcp`), {
      requestInit: { headers: { Authorization: `Bearer fixture_${id.replace(':', '_')}` } },
    }))
    try { return await client.callTool({ name, arguments: args }) }
    finally { await client.close() }
  }
  const listed = await call(user.owner, 'list_lists')
  return { store, call, listed }
}

const data = (result: any) => result.structuredContent as Record<string, any>
const denied = (result: any) =>
  expect(result).toMatchObject({ isError: true, structuredContent: { code: 'ACCESS_DENIED' } })

describe('KinList MCP contract', () => {
  it('resolves accessible lists deterministically by exact/partial name and all item clues', async () => {
    const { call, store } = await setup()
    const exactId = 'list-exact-house'
    const partialId = 'list-house-travel'
    const homonymId = 'list-house-work'
    for (const [id, name] of [[exactId, 'Casa'], [partialId, 'Casa vacanze'], [homonymId, 'Casa lavoro']]) {
      store.db.run(sql`INSERT INTO lists (id, name, owner_id) VALUES (${id}, ${name}, ${user.owner})`)
    }
    store.db.run(sql`INSERT INTO list_items (id, list_id, text, position) VALUES
      ('item-milk-home', ${exactId}, 'Comprare latte', 1),
      ('item-milk-travel', ${partialId}, 'Comprare latte', 1),
      ('item-passport', ${partialId}, 'Portare passaporto', 2),
      ('item-laptop', ${homonymId}, 'Preparare portatile', 1)`)

    expect(data(await call(user.owner, 'resolve_list', { name: 'cAsA' })))
      .toMatchObject({ match: 'unique', list: { id: exactId, name: 'Casa', role: 'owner' } })
    expect(data(await call(user.owner, 'resolve_list', { name: 'CASA vacanze' })))
      .toMatchObject({ match: 'unique', list: { id: partialId, name: 'Casa vacanze' } })
    expect(data(await call(user.owner, 'resolve_list', { itemTexts: ['latte'] })))
      .toMatchObject({ match: 'ambiguous', candidates: [
        { id: exactId, name: 'Casa', matchedItems: ['Comprare latte'] },
        { id: partialId, name: 'Casa vacanze', matchedItems: ['Comprare latte'], otherItems: ['Portare passaporto'] },
      ] })
    expect(data(await call(user.owner, 'resolve_list', { name: 'casa', itemTexts: ['passaporto', 'portare'] })))
      .toMatchObject({ match: 'unique', list: { id: partialId, name: 'Casa vacanze', matchedItems: ['Portare passaporto'] } })
    expect(data(await call(user.owner, 'resolve_list', { name: 'inesistente' })))
      .toEqual({ match: 'none', candidates: [] })
    expect(await call(user.owner, 'resolve_list', { name: 'Casa', extra: true })).toMatchObject({ isError: true })

    const sharedId = 'list-shared-resolver'
    store.db.run(sql`INSERT INTO lists (id, name, owner_id) VALUES (${sharedId}, 'Condivisa', ${user.owner})`)
    await call(user.owner, 'share_list', { listId: sharedId, userId: user.invited })
    expect(data(await call(user.invited, 'resolve_list', { name: 'condivisa' })))
      .toMatchObject({ match: 'unique', list: { id: sharedId, role: 'recipient' } })
    expect(data(await call(user.outsider, 'resolve_list', { name: 'condivisa' })))
      .toEqual({ match: 'none', candidates: [] })
    denied(await call(user.invited, 'rename_list', { listId: sharedId, name: 'Non autorizzata' }))
    expect(data(await call(user.owner, 'list_lists')).lists).toContainEqual(
      expect.objectContaining({ id: sharedId, name: 'Condivisa', role: 'owner' }))
  })

  it('supports list and item CRUD through the protocol and validates strict inputs', async () => {
    const { call, store } = await setup()
    const created = data(await call(user.solo, 'create_list', { name: 'Piano personale' }))
    const listId = created.list.id as string
    expect(created.list.role).toBe('owner')
    const initial = data(await call(user.solo, 'list_items', { listId }))
    expect(initial.items).toEqual([])
    const added = data(await call(user.solo, 'create_item', { listId, text: 'Inviare il modulo' }))
    expect(added.item).toMatchObject({ listId, text: 'Inviare il modulo', completed: false, position: 1 })
    const itemId = added.item.id as string
    expect(await call(user.solo, 'update_item', { listId, itemId, completed: true, text: 'Inviare il modulo oggi' }))
      .toMatchObject({ structuredContent: { updated: true } })
    expect(data(await call(user.solo, 'list_items', { listId })).items[0])
      .toMatchObject({ id: itemId, text: 'Inviare il modulo oggi', completed: true })
    expect(await call(user.solo, 'rename_list', { listId, name: 'Piano settimanale' }))
      .toMatchObject({ structuredContent: { list: { name: 'Piano settimanale' } } })
    expect(await call(user.solo, 'delete_item', { listId, itemId })).toMatchObject({ structuredContent: { deleted: true } })
    expect(await call(user.solo, 'delete_list', { listId })).toMatchObject({ structuredContent: { deleted: true } })
    expect(await call(user.solo, 'list_items', { listId })).toMatchObject({ isError: true, structuredContent: { code: 'ACCESS_DENIED' } })
    expect(await call(user.solo, 'create_list', { name: '   ' })).toMatchObject({ isError: true })
    expect(await call(user.solo, 'create_list', { name: 'X', ownerId: user.owner })).toMatchObject({ isError: true })
  })

  it('shares read-only with one family member, excludes others, revokes on membership loss', async () => {
    const { call, store } = await setup()
    const listId = data(await call(user.owner, 'create_list', { name: 'Casa' })).list.id as string
    const recipientOptions = data(await call(user.owner, 'list_share_recipients', { listId })).recipients
    expect(recipientOptions).toContainEqual({ userId: user.invited, name: 'Invitato' })
    expect(recipientOptions).not.toContainEqual(expect.objectContaining({ userId: user.outsider }))
    expect(await call(user.owner, 'list_family_members')).toMatchObject({ structuredContent: { names: ['Invitato', 'Membro', 'Owner'] } })
    expect(await call(user.owner, 'list_family_members', { familyId: 'family-a' }))
      .toMatchObject({ structuredContent: { names: ['Invitato', 'Membro', 'Owner'] } })
    denied(await call(user.owner, 'list_family_members', { familyId: 'family-b' }))
    expect(await call(user.owner, 'list_family_members', { familyId: 'family-a', extra: true })).toMatchObject({ isError: true })
    expect(await call(user.owner, 'share_list', { listId, userId: user.invited })).toMatchObject({ structuredContent: { shared: true } })
    expect(data(await call(user.invited, 'list_lists')).lists).toContainEqual({ id: listId, name: 'Casa', role: 'recipient' })
    denied(await call(user.invited, 'rename_list', { listId, name: 'Intrusione' }))
    denied(await call(user.member, 'list_items', { listId }))
    denied(await call(user.outsider, 'list_items', { listId }))
    denied(await call(user.outsider, 'share_list', { listId, userId: user.invited }))
    expect(await call(user.owner, 'revoke_list_share', { listId, userId: user.invited }))
      .toMatchObject({ structuredContent: { revoked: true } })
    denied(await call(user.invited, 'list_items', { listId }))
    await call(user.owner, 'share_list', { listId, userId: user.invited })
    store.db.run(sql`DELETE FROM members WHERE family_id = 'family-a' AND user_id = ${user.invited}`)
    denied(await call(user.invited, 'list_items', { listId }))
    store.db.run(sql`INSERT INTO members (family_id, user_id, name) VALUES ('family-a', ${user.invited}, 'Ritornato')`)
    denied(await call(user.invited, 'list_items', { listId }))
  })

  it('rejects unauthorized and missing resources without disclosing their contents', async () => {
    const { call } = await setup()
    const listId = data(await call(user.owner, 'create_list', { name: 'Privata' })).list.id as string
    denied(await call(user.outsider, 'list_items', { listId }))
    denied(await call(user.member, 'delete_list', { listId }))
    const unknown = await call(user.member, 'list_items', { listId: 'not-a-list' })
    expect(JSON.stringify(unknown)).not.toContain('Privata')
  })

  it('migrates fixture-only legacy rows and chat topic atomically and idempotently', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'kinlist-legacy-'))
    dirs.push(dir)
    const path = join(dir, 'legacy.sqlite')
    const legacy = new DatabaseSync(path)
    legacy.exec(`
      CREATE TABLE families (id TEXT PRIMARY KEY NOT NULL, name TEXT NOT NULL);
      CREATE TABLE members (family_id TEXT NOT NULL REFERENCES families(id), user_id TEXT NOT NULL, name TEXT NOT NULL, UNIQUE(family_id, user_id));
      CREATE TABLE shopping_items (id TEXT PRIMARY KEY NOT NULL, family_id TEXT NOT NULL REFERENCES families(id), name TEXT NOT NULL, position INTEGER NOT NULL);
      CREATE TABLE chats (id TEXT PRIMARY KEY NOT NULL, owner_id TEXT NOT NULL, title TEXT NOT NULL, topic TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL, UNIQUE(id, owner_id));
      CREATE TABLE chat_shares (chat_id TEXT NOT NULL, family_id TEXT NOT NULL, owner_id TEXT NOT NULL, user_id TEXT NOT NULL, PRIMARY KEY(chat_id,user_id), CHECK(owner_id <> user_id), FOREIGN KEY(chat_id,owner_id) REFERENCES chats(id,owner_id) ON DELETE CASCADE, FOREIGN KEY(family_id,owner_id) REFERENCES members(family_id,user_id) ON DELETE CASCADE, FOREIGN KEY(family_id,user_id) REFERENCES members(family_id,user_id) ON DELETE CASCADE);
      CREATE TABLE chat_turns (id INTEGER PRIMARY KEY, chat_id TEXT NOT NULL REFERENCES chats(id) ON DELETE CASCADE, question TEXT NOT NULL, answer TEXT NOT NULL, created_at TEXT NOT NULL);
      INSERT INTO families VALUES ('legacy-family','Famiglia legacy');
      INSERT INTO members VALUES ('legacy-family','tenant:11111111-1111-4111-8111-111111111111','Owner');
      INSERT INTO members VALUES ('legacy-family','tenant:22222222-2222-4222-8222-222222222222','Membro');
      INSERT INTO shopping_items VALUES ('legacy-1','legacy-family','Testo conservato',3);
      INSERT INTO shopping_items VALUES ('legacy-2','legacy-family','Altro testo',7);
      INSERT INTO chats VALUES ('chat-legacy','tenant:11111111-1111-4111-8111-111111111111','Conversazione','groceries','2025-01-01','2025-01-01');
      INSERT INTO chat_turns VALUES (1,'chat-legacy','Domanda','Risposta','2025-01-01');
    `)
    legacy.close()
    const store = openStore(path)
    stores.push(store)
    const migrated = store.db.all<{ id: string; text: string; position: number; completed: number }>(sql`
      SELECT i.id, i.text, i.position, i.completed FROM list_items i ORDER BY i.position
    `)
    expect(migrated).toEqual([
      { id: 'legacy-1', text: 'Testo conservato', position: 3, completed: 0 },
      { id: 'legacy-2', text: 'Altro testo', position: 7, completed: 0 },
    ])
    expect(store.db.get<{ topic: string }>(sql`SELECT topic FROM chats WHERE id = 'chat-legacy'`)?.topic).toBe('lists')
    expect(store.db.get(sql`SELECT id FROM chat_turns WHERE chat_id = 'chat-legacy'`)).toBeTruthy()
    const app = Fastify({ logger: false })
    servers.push(app)
    registerMcp(app, store, async (token) => identity(token.slice('fixture_'.length).replace('_', ':')))
    const address = await app.listen({ host: '127.0.0.1', port: 0 })
    const callLegacy = async (id: string, name: string, args: Record<string, unknown>) => {
      const client = new Client({ name: 'legacy-contract-test', version: '1' })
      await client.connect(new StreamableHTTPClientTransport(new URL(`${address}/mcp`), {
        requestInit: { headers: { Authorization: `Bearer fixture_${id.replace(':', '_')}` } },
      }))
      try { return await client.callTool({ name, arguments: args }) }
      finally { await client.close() }
    }
    const legacyListId = store.db.get<{ id: string }>(sql`SELECT id FROM lists WHERE family_id = 'legacy-family'`)!.id
    expect(data(await callLegacy(user.invited, 'list_lists', {})).lists)
      .toContainEqual({ id: legacyListId, name: 'Lista', role: 'historical_member' })
    expect(data(await callLegacy(user.invited, 'list_items', { listId: legacyListId })).items)
      .toEqual([
        { id: 'legacy-1', text: 'Testo conservato', position: 3, completed: false },
        { id: 'legacy-2', text: 'Altro testo', position: 7, completed: false },
      ])
    denied(await callLegacy(user.invited, 'create_item', { listId: legacyListId, text: 'Non autorizzato' }))
    const privateListId = data(await callLegacy(user.owner, 'create_list', { name: 'Privata owner' })).list.id as string
    store.db.run(sql`INSERT INTO families (id, name) VALUES ('second-family', 'Seconda famiglia')`)
    store.db.run(sql`INSERT INTO members (family_id, user_id, name) VALUES
      ('second-family', ${user.owner}, 'Owner altrove')`)
    const ownerLists = data(await callLegacy(user.owner, 'list_lists', {})).lists
    expect(ownerLists).toContainEqual({ id: privateListId, name: 'Privata owner', role: 'owner' })
    expect(ownerLists).not.toContainEqual(expect.objectContaining({ id: legacyListId }))
    denied(await callLegacy(user.owner, 'list_items', { listId: legacyListId }))
    store.close()
    stores.pop()
    const reopened = openStore(path)
    stores.push(reopened)
    const migratedListId = reopened.db.get<{ id: string }>(sql`SELECT id FROM lists WHERE family_id = 'legacy-family'`)!.id
    expect(reopened.db.all(sql`SELECT id FROM lists WHERE id = ${migratedListId}`)).toHaveLength(1)
    expect(reopened.db.all(sql`SELECT id FROM list_items WHERE list_id = ${migratedListId}`)).toHaveLength(2)
  })

  it('rolls back a failed migration and can retry after the fixture conflict is corrected', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'kinlist-retry-'))
    dirs.push(dir)
    const path = join(dir, 'legacy-conflict.sqlite')
    const legacy = new DatabaseSync(path)
    const familyId = 'family-conflict'
    const collisionId = `legacy-${createHash('sha256').update(familyId).digest('hex')}`
    legacy.exec(`
      CREATE TABLE families (id TEXT PRIMARY KEY NOT NULL, name TEXT NOT NULL);
      CREATE TABLE members (family_id TEXT NOT NULL REFERENCES families(id), user_id TEXT NOT NULL, name TEXT NOT NULL, UNIQUE(family_id, user_id));
      CREATE TABLE shopping_items (id TEXT PRIMARY KEY NOT NULL, family_id TEXT NOT NULL REFERENCES families(id), name TEXT NOT NULL, position INTEGER NOT NULL);
      CREATE TABLE chats (id TEXT PRIMARY KEY NOT NULL, owner_id TEXT NOT NULL, title TEXT NOT NULL, topic TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL, UNIQUE(id, owner_id));
      CREATE TABLE chat_shares (chat_id TEXT NOT NULL, family_id TEXT NOT NULL, owner_id TEXT NOT NULL, user_id TEXT NOT NULL, PRIMARY KEY(chat_id,user_id), CHECK(owner_id <> user_id), FOREIGN KEY(chat_id,owner_id) REFERENCES chats(id,owner_id) ON DELETE CASCADE, FOREIGN KEY(family_id,owner_id) REFERENCES members(family_id,user_id) ON DELETE CASCADE, FOREIGN KEY(family_id,user_id) REFERENCES members(family_id,user_id) ON DELETE CASCADE);
      CREATE TABLE chat_turns (id INTEGER PRIMARY KEY, chat_id TEXT NOT NULL REFERENCES chats(id) ON DELETE CASCADE, question TEXT NOT NULL, answer TEXT NOT NULL, created_at TEXT NOT NULL);
      CREATE TABLE lists (id TEXT PRIMARY KEY NOT NULL, name TEXT NOT NULL, owner_id TEXT, family_id TEXT, legacy_readonly INTEGER NOT NULL, UNIQUE(id, owner_id));
    `)
    legacy.exec(`INSERT INTO families VALUES ('family-a','A'),('${familyId}','B');
      INSERT INTO members VALUES ('family-a','tenant:11111111-1111-4111-8111-111111111111','Owner');
      INSERT INTO members VALUES ('${familyId}','tenant:11111111-1111-4111-8111-111111111111','Owner');
      INSERT INTO shopping_items VALUES ('first-item','family-a','First',1),('conflicting-item','${familyId}','Conflict',1);
      INSERT INTO lists VALUES ('${collisionId}','Occupied',NULL,'${familyId}',1);
      INSERT INTO chats VALUES ('rollback-chat','tenant:11111111-1111-4111-8111-111111111111','Chat','groceries','2025','2025');
    `)
    legacy.close()
    expect(() => openStore(path)).toThrow()
    const afterFailure = new DatabaseSync(path)
    expect(afterFailure.prepare(`SELECT name FROM sqlite_master WHERE type='table' AND name='list_items'`).get()).toBeUndefined()
    expect(afterFailure.prepare(`SELECT topic FROM chats WHERE id='rollback-chat'`).get()).toEqual({ topic: 'groceries' })
    afterFailure.prepare('DELETE FROM lists WHERE id = ?').run(collisionId)
    afterFailure.close()

    const retry = openStore(path)
    stores.push(retry)
    expect(retry.db.all(sql`SELECT id FROM list_items ORDER BY id`)).toHaveLength(2)
    expect(retry.db.get<{ topic: string }>(sql`SELECT topic FROM chats WHERE id='rollback-chat'`)?.topic).toBe('lists')
    expect(retry.db.all(sql`SELECT version FROM schema_migrations WHERE version=1`)).toHaveLength(1)
  })
})
