import type { FastifyInstance } from 'fastify'
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js'
import { z } from 'zod'
import { sql } from 'drizzle-orm'
import { AuthError, bearerToken, type TokenVerifier } from '../auth.js'
import type { Store } from './store.js'
import { messages } from '../../shared/i18n/index.js'

const id = z.string().trim().min(1).max(128)
const name = z.string().trim().min(1).max(120)
const itemText = z.string().trim().min(1).max(500)
const noArgs = z.strictObject({})
const familyArgs = z.strictObject({ familyId: id.optional() })
const listIdArgs = z.strictObject({ listId: id })
const resolveListArgs = z.strictObject({
  name: z.string().trim().min(1).max(120).optional(),
  itemTexts: z.array(itemText).min(1).max(5).optional(),
}).refine((value) => value.name !== undefined || value.itemTexts !== undefined)
const createListArgs = z.strictObject({ name })
const renameListArgs = z.strictObject({ listId: id, name })
const itemArgs = z.strictObject({ listId: id, text: itemText })
const updateItemArgs = z.strictObject({
  listId: id, itemId: id, text: itemText.optional(), completed: z.boolean().optional(),
}).refine((value) => value.text !== undefined || value.completed !== undefined)
const deleteItemArgs = z.strictObject({ listId: id, itemId: id })
const shareArgs = z.strictObject({ listId: id, userId: id })

type Role = 'owner' | 'recipient' | 'historical_member'
type ListRow = { id: string; name: string; owner_id: string | null; family_id: string | null; legacy_readonly: number }
type ToolResult = { structuredContent: Record<string, unknown>; content: { type: 'text'; text: string }[] }
type QueryDb = Pick<Store['db'], 'all' | 'get' | 'run'>

function denied(): ToolResult {
  return { isError: true, structuredContent: { code: 'ACCESS_DENIED' }, content: [{ type: 'text', text: messages.mcp.accessDenied }] } as ToolResult
}
function invalid(): ToolResult {
  return { isError: true, structuredContent: { code: 'INVALID_ARGUMENTS' }, content: [{ type: 'text', text: messages.mcp.invalidArguments }] } as ToolResult
}
function result(value: Record<string, unknown>): ToolResult {
  return { structuredContent: value, content: [{ type: 'text', text: JSON.stringify(value) }] }
}

export function registerMcp(app: FastifyInstance, store: Store, verifyToken: TokenVerifier): void {
  app.post('/mcp', async (request, reply) => {
    reply.raw.setHeader('Cache-Control', 'no-store')
    let identity
    try {
      identity = await verifyToken(bearerToken(request.headers.authorization))
    } catch (error) {
      const code = error instanceof AuthError ? error.code : 'SERVICE_UNAVAILABLE'
      request.log.warn({ requestId: request.id, code }, 'MCP authentication rejected')
      const status = code === 'UNAUTHENTICATED' ? 401 : code === 'ACCESS_DENIED' ? 403 : 503
      reply.code(status)
      if (status === 401) reply.header('www-authenticate', 'Bearer')
      reply.send({ error: code.toLowerCase() })
      return
    }

    const userId = `${identity.tenantId}:${identity.objectId}`
    const mcp = new McpServer({ name: 'kinlist', version: '1.0.0' })
    const parse = <T>(schema: z.ZodType<T>, raw: unknown): T | undefined => {
      const parsed = schema.safeParse(raw)
      return parsed.success ? parsed.data : undefined
    }
    const currentMembership = (db: QueryDb = store.db) => {
      const rows = db.all<{ family_id: string }>(sql`SELECT family_id FROM members WHERE user_id = ${userId} LIMIT 2`)
      return rows.length === 1 ? rows[0].family_id : undefined
    }
    const authorize = (listId: string, db: QueryDb = store.db): { list: ListRow; role: Role } | undefined => {
      const list = db.get<ListRow>(sql`SELECT id, name, owner_id, family_id, legacy_readonly FROM lists WHERE id = ${listId}`)
      if (!list) return
      if (list.owner_id === userId && !list.legacy_readonly) return { list, role: 'owner' }
      if (list.legacy_readonly && list.family_id && currentMembership(db) === list.family_id) {
        return { list, role: 'historical_member' }
      }
      if (db.get(sql`SELECT 1 FROM list_shares WHERE list_id = ${listId} AND user_id = ${userId}`)) {
        return { list, role: 'recipient' }
      }
    }
    const register = <T>(toolName: string, title: string, description: string, schema: z.ZodType<T>,
      handler: (args: T) => ToolResult | Promise<ToolResult>) => {
      mcp.registerTool(toolName, { title, description, inputSchema: schema }, async (raw) => {
        const args = parse(schema, raw)
        if (!args) return invalid()
        try { return await handler(args) }
        catch {
          request.log.error({ requestId: request.id, code: 'INTERNAL_ERROR', tool: toolName }, 'MCP tool failed')
          return { isError: true, structuredContent: { code: 'INTERNAL_ERROR' }, content: [{ type: 'text', text: messages.mcp.internalError }] }
        }
      })
    }

    register('resolve_list', 'Trova una lista per indizi', 'Trova liste accessibili usando il nome (corrispondenza esatta o parziale, senza distinzione tra maiuscole e minuscole) e/o tutte le voci indicate. Gli ID sono interni: usa l’ID solo dopo un risultato unico; in caso di più corrispondenze chiedi un indizio più preciso e non eseguire mutazioni.', resolveListArgs,
      ({ name: listName, itemTexts }: { name?: string; itemTexts?: string[] }) => {
        return store.db.transaction((tx) => {
          const rows = tx.all<{
            id: string; name: string; role: Role; itemText: string | null
          }>(sql`
            WITH accessible AS (
              SELECT l.id, l.name,
                CASE
                  WHEN l.owner_id = ${userId} AND l.legacy_readonly = 0 THEN 'owner'
                  WHEN EXISTS (SELECT 1 FROM list_shares s WHERE s.list_id = l.id AND s.user_id = ${userId}) THEN 'recipient'
                  WHEN l.legacy_readonly = 1 AND l.family_id IS NOT NULL
                    AND (SELECT COUNT(*) FROM members m WHERE m.user_id = ${userId}) = 1
                    AND EXISTS (SELECT 1 FROM members m WHERE m.user_id = ${userId} AND m.family_id = l.family_id)
                    THEN 'historical_member'
                END AS role
              FROM lists l
            )
            SELECT a.id, a.name, a.role, i.text AS itemText
            FROM accessible a LEFT JOIN list_items i ON i.list_id = a.id
            WHERE a.role IS NOT NULL
            ORDER BY a.name COLLATE NOCASE, a.id, i.position, i.id
          `)
          const candidates = new Map<string, { id: string; name: string; role: Role; items: string[] }>()
          for (const row of rows) {
            let candidate = candidates.get(row.id)
            if (!candidate) {
              candidate = { id: row.id, name: row.name, role: row.role, items: [] }
              candidates.set(row.id, candidate)
            }
            if (row.itemText !== null) candidate.items.push(row.itemText)
          }
          const itemNeedles = itemTexts?.map((text) => text.toLocaleLowerCase('it')) ?? []
          let matches = [...candidates.values()].filter((candidate) =>
            itemNeedles.every((needle) => candidate.items.some((text) => text.toLocaleLowerCase('it').includes(needle))))
          if (listName !== undefined) {
            const needle = listName.toLocaleLowerCase('it')
            matches = matches.filter((candidate) => candidate.name.toLocaleLowerCase('it').includes(needle))
            const exact = matches.filter((candidate) => candidate.name.toLocaleLowerCase('it') === needle)
            if (exact.length) matches = exact
          }
          const matched = matches.map((candidate) => ({
            ...candidate,
            matchedItems: candidate.items.filter((text) =>
              itemNeedles.some((needle) => text.toLocaleLowerCase('it').includes(needle))),
          }))
          if (matched.length === 0) return result({ match: 'none', candidates: [] })
          if (matched.length > 1) {
            return result({
              match: 'ambiguous',
              candidates: matched.map(({ id, name: matchedName, role, matchedItems }) =>
                ({
                  id, name: matchedName, role,
                  matchedItems: itemNeedles.length ? matchedItems : candidates.get(id)!.items.slice(0, 3),
                  otherItems: itemNeedles.length
                    ? candidates.get(id)!.items.filter((text) => !matchedItems.includes(text)).slice(0, 3)
                    : [],
                })),
            })
          }
          const [match] = matched
          return result({ match: 'unique', list: { id: match.id, name: match.name, role: match.role, matchedItems: match.matchedItems } })
        }, { behavior: 'deferred' })
      })
    register('list_lists', 'Elenca le liste', 'Elenca le liste personali, condivise e storiche accessibili. Per agire su una lista, usa prima resolve_list con il suo nome o con il testo delle voci; gli ID sono interni.', noArgs, () => {
      const rows = store.db.all<{ id: string; name: string; role: Role }>(sql`
        WITH accessible AS (
          SELECT l.id, l.name,
            CASE
              WHEN l.owner_id = ${userId} AND l.legacy_readonly = 0 THEN 'owner'
              WHEN EXISTS (SELECT 1 FROM list_shares s WHERE s.list_id = l.id AND s.user_id = ${userId}) THEN 'recipient'
              WHEN l.legacy_readonly = 1 AND l.family_id IS NOT NULL
                AND (SELECT COUNT(*) FROM members m WHERE m.user_id = ${userId}) = 1
                AND EXISTS (SELECT 1 FROM members m WHERE m.user_id = ${userId} AND m.family_id = l.family_id)
                THEN 'historical_member'
            END AS role
          FROM lists l
        )
        SELECT id, name, role FROM accessible WHERE role IS NOT NULL ORDER BY name, id
      `)
      return result({ lists: rows })
    })
    register('create_list', 'Crea una lista', 'Crea una lista personale solo quando l’utente chiede esplicitamente una nuova lista; non usarlo per aggiungere voci a una lista esistente.', createListArgs, ({ name: listName }: { name: string }) => {
      const listId = crypto.randomUUID()
      store.db.run(sql`INSERT INTO lists (id, name, owner_id) VALUES (${listId}, ${listName}, ${userId})`)
      return result({ list: { id: listId, name: listName, role: 'owner' } })
    })
    register('rename_list', 'Rinomina una lista', 'Rinomina una lista personale di cui sei proprietario. Risolvi prima la lista con resolve_list; gli ID sono interni.', renameListArgs,
      ({ listId, name: listName }: { listId: string; name: string }) => {
        return store.db.transaction((tx) => {
          const access = authorize(listId, tx)
          if (!access || access.role !== 'owner') return denied()
          tx.run(sql`UPDATE lists SET name = ${listName} WHERE id = ${listId}`)
          return result({ list: { id: listId, name: listName } })
        }, { behavior: 'immediate' })
      })
    register('delete_list', 'Elimina una lista', 'Elimina una lista personale e le sue voci. Risolvi prima la lista con resolve_list; gli ID sono interni.', listIdArgs, ({ listId }: { listId: string }) => {
      return store.db.transaction((tx) => {
        const access = authorize(listId, tx)
        if (!access || access.role !== 'owner') return denied()
        tx.run(sql`DELETE FROM lists WHERE id = ${listId}`)
        return result({ deleted: true })
      }, { behavior: 'immediate' })
    })
    register('list_items', 'Elenca le voci', 'Elenca le voci di una lista accessibile. Risolvi prima la lista con resolve_list usando nome o voci; gli ID sono interni.', listIdArgs, ({ listId }: { listId: string }) => {
      return store.db.transaction((tx) => {
        if (!authorize(listId, tx)) return denied()
        const items = tx.all<{ id: string; text: string; position: number; completed: number }>(
          sql`SELECT id, text, position, completed FROM list_items WHERE list_id = ${listId} ORDER BY position, id`)
        return result({ items: items.map((item) => ({ ...item, completed: Boolean(item.completed) })) })
      }, { behavior: 'deferred' })
    })
    register('create_item', 'Aggiungi una voce', 'Aggiunge una voce non completata a una lista personale di cui sei proprietario. Risolvi prima la lista con resolve_list; gli ID sono interni (usa l’ID restituito da create_list per una lista appena creata).', itemArgs,
      ({ listId, text }: { listId: string; text: string }) => {
        return store.db.transaction((tx) => {
          const access = authorize(listId, tx)
          if (!access || access.role !== 'owner') return denied()
          const itemId = crypto.randomUUID()
          const position = tx.get<{ next: number }>(sql`SELECT COALESCE(MAX(position), 0) + 1 AS next FROM list_items WHERE list_id = ${listId}`)!.next
          tx.run(sql`INSERT INTO list_items (id, list_id, text, position, completed) VALUES (${itemId}, ${listId}, ${text}, ${position}, 0)`)
          return result({ item: { id: itemId, listId, text, position, completed: false } })
        }, { behavior: 'immediate' })
      })
    register('update_item', 'Modifica una voce', 'Modifica testo o completamento di una voce in una lista personale di cui sei proprietario. Risolvi prima la lista con resolve_list; gli ID sono interni.', updateItemArgs,
      ({ listId, itemId, text, completed }: { listId: string; itemId: string; text?: string; completed?: boolean }) => {
        return store.db.transaction((tx) => {
          const access = authorize(listId, tx)
          if (!access || access.role !== 'owner') return denied()
          const item = tx.get(sql`SELECT id FROM list_items WHERE id = ${itemId} AND list_id = ${listId}`)
          if (!item) return denied()
          tx.run(sql`UPDATE list_items SET text = COALESCE(${text ?? null}, text),
            completed = COALESCE(${completed === undefined ? null : Number(completed)}, completed)
            WHERE id = ${itemId} AND list_id = ${listId}`)
          return result({ updated: true })
        }, { behavior: 'immediate' })
      })
    register('delete_item', 'Rimuovi una voce', 'Rimuove una voce da una lista personale di cui sei proprietario. Risolvi prima la lista con resolve_list; gli ID sono interni.', deleteItemArgs,
      ({ listId, itemId }: { listId: string; itemId: string }) => {
        return store.db.transaction((tx) => {
          const access = authorize(listId, tx)
          if (!access || access.role !== 'owner') return denied()
          const deleted = tx.run(sql`DELETE FROM list_items WHERE id = ${itemId} AND list_id = ${listId}`)
          if (!deleted.changes) return denied()
          return result({ deleted: true })
        }, { behavior: 'immediate' })
      })
    register('list_family_members', 'Legge i membri della famiglia', 'Legge i nomi dei membri della famiglia autenticata (contratto compatibile).',
      familyArgs, ({ familyId: requestedFamilyId }: { familyId?: string }) => {
        return store.db.transaction((tx) => {
          const familyId = currentMembership(tx)
          if (!familyId || (requestedFamilyId && requestedFamilyId !== familyId)) return denied()
          const names = tx.all<{ name: string }>(sql`SELECT name FROM members WHERE family_id = ${familyId} ORDER BY name`).map(({ name: memberName }) => memberName)
          return result({ names })
        }, { behavior: 'deferred' })
      })
    register('list_share_recipients', 'Elenca i destinatari disponibili', 'Risolve gli ID dei membri della tua famiglia autorizzabili per la condivisione di una lista di tua proprietà.', listIdArgs,
      ({ listId }: { listId: string }) => {
        return store.db.transaction((tx) => {
          const access = authorize(listId, tx)
          const familyId = currentMembership(tx)
          if (!access || access.role !== 'owner' || !familyId) return denied()
          const recipients = tx.all<{ userId: string; name: string }>(sql`
            SELECT user_id AS userId, name FROM members
            WHERE family_id = ${familyId} AND user_id <> ${userId} ORDER BY name, user_id
          `)
          return result({ recipients })
        }, { behavior: 'deferred' })
      })
    register('share_list', 'Condivide una lista', 'Condivide in sola lettura una lista personale con un membro della tua famiglia. Risolvi prima la lista con resolve_list; gli ID sono interni.', shareArgs,
      ({ listId, userId: recipientId }: { listId: string; userId: string }) => {
        return store.db.transaction((tx) => {
          const access = authorize(listId, tx)
          const familyId = currentMembership(tx)
          if (!access || access.role !== 'owner' || !familyId || recipientId === userId ||
            !tx.get(sql`SELECT 1 FROM members WHERE family_id = ${familyId} AND user_id = ${recipientId}`)) return denied()
          tx.run(sql`INSERT OR IGNORE INTO list_shares (list_id, family_id, owner_id, user_id)
            VALUES (${listId}, ${familyId}, ${userId}, ${recipientId})`)
          return result({ shared: true })
        }, { behavior: 'immediate' })
      })
    register('revoke_list_share', 'Revoca una condivisione', 'Revoca l’accesso condiviso a una lista di tua proprietà. Risolvi prima la lista con resolve_list; gli ID sono interni.', shareArgs,
      ({ listId, userId: recipientId }: { listId: string; userId: string }) => {
        return store.db.transaction((tx) => {
          const access = authorize(listId, tx)
          if (!access || access.role !== 'owner') return denied()
          tx.run(sql`DELETE FROM list_shares WHERE list_id = ${listId} AND user_id = ${recipientId}`)
          return result({ revoked: true })
        }, { behavior: 'immediate' })
      })

    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true })
    try {
      await mcp.connect(transport)
      reply.hijack()
      await transport.handleRequest(request.raw, reply.raw, request.body)
    } catch {
      request.log.error({ requestId: request.id, code: 'INTERNAL_ERROR' }, 'MCP request failed')
      if (!reply.raw.headersSent) {
        reply.raw.writeHead(500, { 'Content-Type': 'application/json' })
        reply.raw.end(JSON.stringify({ error: 'internal_error' }))
      } else if (!reply.raw.writableEnded) reply.raw.end()
    } finally {
      await transport.close().catch(() => undefined)
      await mcp.close().catch(() => undefined)
    }
  })
}
