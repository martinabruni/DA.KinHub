import { createHash, randomBytes, randomUUID } from 'node:crypto'
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import type { RawServerDefault } from 'fastify'
import type { Server as HttpsServer } from 'node:https'
import { sql } from 'drizzle-orm'
import { z } from 'zod'
import type { Family, FamilyRole } from '../shared/family.js'
import { messages } from '../shared/i18n/index.js'
import { AuthError, type Identity } from './auth.js'
import type { Store } from './mcp/store.js'

const familyName = z.string().trim().min(1).max(120)
const email = z.email().trim().max(254).transform((value) => value.toLowerCase())
const tokenSchema = z.string().min(32).max(128)
const roleSchema = z.enum(['owner', 'member'])

export type FamilyErrorCode =
  | 'FAMILY_NOT_FOUND'
  | 'FAMILY_EXISTS'
  | 'FAMILY_LAST_OWNER'
  | 'FAMILY_INVALID_INVITATION'
  | 'FAMILY_INVITATION_EMAIL_MISMATCH'
  | 'FAMILY_INVITATION_USED'
  | 'FAMILY_TURN_UNCONFIRMED'
  | 'FAMILY_INVALID_INPUT'
  | 'PROFILE_CONFIRMATION_REQUIRED'

export class FamilyError extends Error {
  constructor(readonly code: FamilyErrorCode) {
    super(code)
  }
}

function actorId(identity: Identity) {
  return `${identity.tenantId}:${identity.objectId}`
}

type FamilyRow = { id: string; name: string; legacyUnclaimed: number }
type MemberRow = {
  id: string
  name: string
  email: string | null
  role: FamilyRole
  photoUrl: string | null
}

export function familyDomain(store: Store, identity: Identity) {
  const userId = actorId(identity)
  const userName = identity.displayName?.trim() || 'Utente'
  const write = { behavior: 'immediate' } as const

  function currentFamily(db: Pick<Store['db'], 'all' | 'get'>) {
    const rows = db.all<{ familyId: string; name: string; role: FamilyRole; legacyUnclaimed: number }>(sql`
      SELECT f.id AS familyId, f.name, m.role, f.legacy_unclaimed AS legacyUnclaimed
      FROM members m JOIN families f ON f.id = m.family_id WHERE m.user_id = ${userId} LIMIT 2
    `)
    if (rows.length > 1) throw new Error('Membership integrity violation')
    return rows[0]
  }

  function detail(db: Pick<Store['db'], 'all' | 'get'>): Family | null {
    const current = currentFamily(db)
    if (!current) return null
    const members = db.all<MemberRow>(sql`
      SELECT user_id AS id, name, email, role, photo_url AS photoUrl
      FROM members WHERE family_id = ${current.familyId} ORDER BY name, user_id
    `)
    return {
      id: current.familyId,
      name: current.name,
      myRole: current.role,
      members,
      ...(current.legacyUnclaimed ? { ownershipSetupRequired: true } : {}),
    }
  }

  function owner(db: Pick<Store['db'], 'all' | 'get'>) {
    const current = currentFamily(db)
    if (!current || current.role !== 'owner' || current.legacyUnclaimed) throw new AuthError('ACCESS_DENIED')
    return current
  }

  function closeEmptyFamily(db: Pick<Store['db'], 'get' | 'run'>, familyId: string) {
    if (db.get(sql`SELECT 1 FROM members WHERE family_id = ${familyId}`)) return

    // Invites and their join requests are no longer actionable once a family has no members.
    db.run(sql`DELETE FROM family_invitations WHERE family_id = ${familyId}`)
    const hasLegacyReferences = db.get(sql`
      SELECT 1 WHERE
        EXISTS (SELECT 1 FROM shopping_items WHERE family_id = ${familyId})
        OR EXISTS (SELECT 1 FROM lists WHERE family_id = ${familyId})
    `)
    if (!hasLegacyReferences) {
      db.run(sql`DELETE FROM families WHERE id = ${familyId}
        AND NOT EXISTS (SELECT 1 FROM members WHERE family_id = ${familyId})`)
    }
  }

  function removeMembership(db: Pick<Store['db'], 'get' | 'run'>, familyId: string, memberId: string) {
    const member = db.get<{ familyId: string; role: FamilyRole }>(sql`
      SELECT family_id AS familyId, role FROM members WHERE family_id = ${familyId} AND user_id = ${memberId}
    `)
    if (!member) throw new FamilyError('FAMILY_NOT_FOUND')
    if (member.role === 'owner') {
      const owners = db.get<{ count: number }>(sql`
        SELECT COUNT(*) AS count FROM members WHERE family_id = ${member.familyId} AND role = 'owner'
      `)?.count ?? 0
      if (owners <= 1) throw new FamilyError('FAMILY_LAST_OWNER')
    }
    db.run(sql`DELETE FROM members WHERE family_id = ${member.familyId} AND user_id = ${memberId}`)
    closeEmptyFamily(db, member.familyId)
  }

  return {
    get(): { family: Family | null } {
      return { family: detail(store.db) }
    },
    create(name: unknown): { family: Family } {
      const parsed = familyName.safeParse(name)
        if (!parsed.success) throw new FamilyError('FAMILY_INVALID_INPUT')
      return store.db.transaction((tx) => {
        if (currentFamily(tx)) throw new FamilyError('FAMILY_EXISTS')
        const id = randomUUID()
        tx.run(sql`INSERT INTO families (id, name, legacy_unclaimed) VALUES (${id}, ${parsed.data}, 0)`)
        tx.run(sql`INSERT INTO members (family_id, user_id, name, role, email)
          VALUES (${id}, ${userId}, ${userName}, 'owner', ${identity.verifiedEmail ?? null})`)
        return { family: detail(tx)! }
      }, write)
    },
    rename(name: unknown): { family: Family } {
      const parsed = familyName.safeParse(name)
      if (!parsed.success) throw new FamilyError('FAMILY_INVALID_INPUT')
      return store.db.transaction((tx) => {
        const current = owner(tx)
        tx.run(sql`UPDATE families SET name = ${parsed.data} WHERE id = ${current.familyId}`)
        return { family: detail(tx)! }
      }, write)
    },
    invite(rawEmail: unknown) {
      const parsed = email.safeParse(rawEmail)
      if (!parsed.success) throw new FamilyError('FAMILY_INVALID_INVITATION')
      return store.db.transaction((tx) => {
        const current = owner(tx)
        const token = randomBytes(32).toString('base64url')
        const id = randomUUID()
        const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60_000).toISOString()
        tx.run(sql`INSERT INTO family_invitations
          (id, family_id, email, token_hash, expires_at, created_at, created_by)
          VALUES (${id}, ${current.familyId}, ${parsed.data}, ${createHash('sha256').update(token).digest('hex')},
            ${expiresAt}, ${new Date().toISOString()}, ${userId})`)
        return { invitation: { id, token, url: `/invites#token=${encodeURIComponent(token)}`, expiresAt, email: parsed.data } }
      }, write)
    },
    accept(rawToken: unknown): { family: Family | null; joinRequest?: { id: string; status: 'pending' } } {
      const token = tokenSchema.safeParse(rawToken)
      if (!token.success) throw new FamilyError('FAMILY_INVALID_INVITATION')
      const hash = createHash('sha256').update(token.data).digest('hex')
      return store.db.transaction((tx) => {
        const invite = tx.get<{
          id: string; familyId: string; email: string; expiresAt: string; acceptedBy: string | null
        }>(sql`SELECT id, family_id AS familyId, email, expires_at AS expiresAt, accepted_by AS acceptedBy
          FROM family_invitations WHERE token_hash = ${hash}`)
        if (!invite || invite.expiresAt <= new Date().toISOString()) {
          throw new FamilyError('FAMILY_INVALID_INVITATION')
        }
        if (identity.verifiedEmail && invite.email !== identity.verifiedEmail.toLowerCase()) {
          throw new FamilyError('FAMILY_INVITATION_EMAIL_MISMATCH')
        }
        if (invite.acceptedBy) {
          if (invite.acceptedBy !== userId) throw new FamilyError('FAMILY_INVITATION_USED')
          const request = tx.get<{ id: string; status: 'pending' | 'approved' | 'rejected' }>(sql`
            SELECT id, status FROM family_join_requests WHERE invitation_id = ${invite.id} AND user_id = ${userId}
          `) ?? tx.get<{ id: string; status: 'pending' | 'approved' | 'rejected' }>(sql`
            SELECT id, status FROM family_join_requests
            WHERE family_id = ${invite.familyId} AND user_id = ${userId} AND status = 'pending'
            ORDER BY created_at LIMIT 1
          `)
          if (request?.status === 'pending') return { family: null, joinRequest: { id: request.id, status: 'pending' } }
          if (request?.status === 'approved') return { family: detail(tx) }
          if (!request && currentFamily(tx)?.familyId === invite.familyId) return { family: detail(tx) }
          throw new FamilyError('FAMILY_INVITATION_USED')
        }
        const existingMembership = currentFamily(tx)
        if (existingMembership) {
          if (existingMembership.familyId === invite.familyId) return { family: detail(tx) }
          throw new FamilyError('FAMILY_EXISTS')
        }
        const family = tx.get<FamilyRow>(sql`SELECT id, name, legacy_unclaimed AS legacyUnclaimed
          FROM families WHERE id = ${invite.familyId}`)
        if (!family) throw new FamilyError('FAMILY_INVALID_INVITATION')
        if (!identity.verifiedEmail) {
          let request = tx.get<{ id: string; status: 'pending' | 'approved' | 'rejected' }>(sql`
            SELECT id, status FROM family_join_requests
            WHERE family_id = ${family.id} AND user_id = ${userId} AND status = 'pending'
          `)
          if (!request) {
            const requestId = randomUUID()
            tx.run(sql`INSERT INTO family_join_requests
              (id, family_id, invitation_id, user_id, name, verified_email, invited_email, created_at)
              VALUES (${requestId}, ${family.id}, ${invite.id}, ${userId}, ${userName}, NULL, ${invite.email},
                ${new Date().toISOString()})`)
            request = { id: requestId, status: 'pending' }
          }
          tx.run(sql`UPDATE family_invitations SET accepted_at = ${new Date().toISOString()}, accepted_by = ${userId}
            WHERE id = ${invite.id} AND accepted_by IS NULL`)
          return { family: null, joinRequest: { id: request.id, status: 'pending' } }
        }
        tx.run(sql`INSERT INTO members (family_id, user_id, name, role, email)
          VALUES (${family.id}, ${userId}, ${userName}, 'member', ${identity.verifiedEmail!.toLowerCase()})`)
        tx.run(sql`UPDATE family_invitations SET accepted_at = ${new Date().toISOString()}, accepted_by = ${userId}
          WHERE id = ${invite.id} AND accepted_by IS NULL`)
        return { family: detail(tx) }
      }, write)
    },
    joinRequests() {
      return store.db.transaction((tx) => {
        const current = owner(tx)
        return {
          requests: tx.all<{
            id: string
            userId: string
            name: string
            verifiedEmail: string | null
            invitedEmail: string
            createdAt: string
          }>(sql`SELECT id, user_id AS userId, name, verified_email AS verifiedEmail,
              invited_email AS invitedEmail, created_at AS createdAt
            FROM family_join_requests
            WHERE family_id = ${current.familyId} AND status = 'pending'
            ORDER BY created_at, id`),
        }
      }, { behavior: 'deferred' })
    },
    approveJoinRequest(requestId: string) {
      return store.db.transaction((tx) => {
        const current = owner(tx)
        const request = tx.get<{
          id: string; familyId: string; userId: string; name: string
          invitedEmail: string
        }>(sql`SELECT id, family_id AS familyId, user_id AS userId, name,
              invited_email AS invitedEmail
          FROM family_join_requests
          WHERE id = ${requestId} AND family_id = ${current.familyId} AND status = 'pending'`)
        if (!request) throw new FamilyError('FAMILY_NOT_FOUND')
        if (tx.get(sql`SELECT 1 FROM members WHERE user_id = ${request.userId}`)) {
          throw new FamilyError('FAMILY_EXISTS')
        }
        tx.run(sql`INSERT INTO members (family_id, user_id, name, role, email)
          VALUES (${request.familyId}, ${request.userId}, ${request.name}, 'member',
            ${request.invitedEmail})`)
        tx.run(sql`UPDATE family_join_requests SET status = 'approved', reviewed_at = ${new Date().toISOString()},
          reviewed_by = ${userId} WHERE id = ${request.id} AND status = 'pending'`)
        return { family: detail(tx)! }
      }, write)
    },
    rejectJoinRequest(requestId: string) {
      return store.db.transaction((tx) => {
        const current = owner(tx)
        const result = tx.run(sql`UPDATE family_join_requests SET status = 'rejected',
          reviewed_at = ${new Date().toISOString()}, reviewed_by = ${userId}
          WHERE id = ${requestId} AND family_id = ${current.familyId} AND status = 'pending'`)
        if (!result.changes) throw new FamilyError('FAMILY_NOT_FOUND')
      }, write)
    },
    setRole(memberId: string, role: FamilyRole): { family: Family } {
      const parsedId = z.string().min(1).max(256).safeParse(memberId)
      if (!parsedId.success) throw new FamilyError('FAMILY_NOT_FOUND')
      const parsedRole = roleSchema.safeParse(role)
      if (!parsedRole.success) throw new FamilyError('FAMILY_NOT_FOUND')
      return store.db.transaction((tx) => {
        const current = owner(tx)
        const target = tx.get<{ role: FamilyRole }>(sql`
          SELECT role FROM members WHERE family_id = ${current.familyId} AND user_id = ${memberId}
        `)
        if (!target) throw new FamilyError('FAMILY_NOT_FOUND')
        if (target.role === 'owner' && parsedRole.data === 'member') {
          const ownerCount = tx.get<{ count: number }>(sql`
            SELECT COUNT(*) AS count FROM members WHERE family_id = ${current.familyId} AND role = 'owner'
          `)?.count ?? 0
          if (ownerCount <= 1) throw new FamilyError('FAMILY_LAST_OWNER')
        }
        tx.run(sql`UPDATE members SET role = ${parsedRole.data}
          WHERE family_id = ${current.familyId} AND user_id = ${memberId}`)
        return { family: detail(tx)! }
      }, write)
    },
    remove(memberId: string) {
      return store.db.transaction((tx) => {
        const current = owner(tx)
        if (memberId === userId) throw new AuthError('ACCESS_DENIED')
        if (!tx.get(sql`SELECT 1 FROM members WHERE family_id = ${current.familyId} AND user_id = ${memberId}`)) {
          throw new FamilyError('FAMILY_NOT_FOUND')
        }
        removeMembership(tx, current.familyId, memberId)
      }, write)
    },
    leave() {
      return store.db.transaction((tx) => {
        if (!currentFamily(tx)) throw new FamilyError('FAMILY_NOT_FOUND')
        removeMembership(tx, currentFamily(tx)!.familyId, userId)
      }, write)
    },
    deleteProfile(confirmed: unknown) {
      if (confirmed !== true) throw new FamilyError('PROFILE_CONFIRMATION_REQUIRED')
      return store.db.transaction((tx) => {
        const current = currentFamily(tx)
        if (current?.role === 'owner') {
          const count = tx.get<{ count: number }>(sql`
            SELECT COUNT(*) AS count FROM members WHERE family_id = ${current.familyId} AND role = 'owner'
          `)?.count ?? 0
          const memberCount = tx.get<{ count: number }>(sql`
            SELECT COUNT(*) AS count FROM members WHERE family_id = ${current.familyId}
          `)?.count ?? 0
          if (count <= 1 && memberCount > 1) throw new FamilyError('FAMILY_LAST_OWNER')
        }
        tx.run(sql`DELETE FROM family_join_requests WHERE user_id = ${userId} AND status = 'pending'`)
        tx.run(sql`DELETE FROM family_invitations WHERE accepted_by = ${userId}`)
        tx.run(sql`DELETE FROM family_invitations WHERE created_by = ${userId} AND accepted_by IS NULL`)
        tx.run(sql`DELETE FROM chats WHERE owner_id = ${userId}`)
        tx.run(sql`DELETE FROM lists WHERE owner_id = ${userId}`)
        tx.run(sql`DELETE FROM family_chat_turns WHERE author_id = ${userId}`)
        tx.run(sql`DELETE FROM members WHERE user_id = ${userId}`)
        if (current) closeEmptyFamily(tx, current.familyId)
      }, write)
    },
    currentFamilyId(db: Pick<Store['db'], 'all' | 'get'> = store.db) {
      return currentFamily(db)?.familyId
    },
    familyChat(): {
      id: string
      familyId: string
      title: string
      messages: { id: string; author: 'user' | 'assistant'; authorId: string | null; text: string; createdAt: string }[]
    } {
      const familyId = currentFamily(store.db)?.familyId
      if (!familyId) throw new FamilyError('FAMILY_NOT_FOUND')
      const turns = store.db.all<{
        id: number
        authorId: string
        authorName: string | null
        question: string
        answer: string
        createdAt: string
      }>(sql`SELECT t.id, t.author_id AS authorId,
        (SELECT name FROM members WHERE family_id = t.family_id AND user_id = t.author_id) AS authorName,
        t.question, t.answer, t.created_at AS createdAt
        FROM family_chat_turns t WHERE t.family_id = ${familyId} ORDER BY t.id`)
      return {
        id: `family:${familyId}`,
        familyId,
        title: currentFamily(store.db)!.name,
        messages: turns.flatMap((turn) => [
          { id: `${turn.id}:user`, author: 'user' as const, authorId: turn.authorId, text: turn.question, createdAt: turn.createdAt },
          { id: `${turn.id}:assistant`, author: 'assistant' as const, authorId: null, text: turn.answer, createdAt: turn.createdAt },
        ]),
      }
    },
    replayFamilyTurn(expectedFamilyId: string, requestId: string, question: string) {
      const familyId = currentFamily(store.db)?.familyId
      if (familyId !== expectedFamilyId) throw new FamilyError('FAMILY_NOT_FOUND')
      const request = store.db.get<{ id: number | null; question: string; answer: string }>(sql`
        SELECT t.id, t.question, t.answer FROM family_chat_turn_requests r
        LEFT JOIN family_chat_turns t ON t.id = r.turn_id
        WHERE r.family_id = ${familyId} AND r.request_id = ${requestId}
      `)
      if (!request) return
      if (request.id === null) throw new FamilyError('FAMILY_TURN_UNCONFIRMED')
      if (request.question !== question) throw new FamilyError('FAMILY_INVALID_INVITATION')
      return request.answer
    },
    markFamilyTurnBeforeWrite(expectedFamilyId: string, requestId: string) {
      store.db.transaction((tx) => {
        const familyId = currentFamily(tx)?.familyId
        if (familyId !== expectedFamilyId) throw new FamilyError('FAMILY_NOT_FOUND')
        tx.run(sql`INSERT INTO family_chat_turn_requests (family_id, request_id)
          VALUES (${familyId}, ${requestId}) ON CONFLICT (family_id, request_id) DO NOTHING`)
      }, write)
    },
    cancelFamilyTurnReservation(expectedFamilyId: string, requestId: string) {
      store.db.transaction((tx) => {
        const familyId = currentFamily(tx)?.familyId
        if (familyId !== expectedFamilyId) return
        tx.run(sql`DELETE FROM family_chat_turn_requests WHERE family_id = ${familyId}
          AND request_id = ${requestId} AND turn_id IS NULL`)
      }, write)
    },
    recordFamilyTurn(expectedFamilyId: string, question: string, answer: string, requestId?: string) {
      return store.db.transaction((tx) => {
        const familyId = currentFamily(tx)?.familyId
        if (familyId !== expectedFamilyId) throw new FamilyError('FAMILY_NOT_FOUND')
        const createdAt = new Date().toISOString()
        const { lastInsertRowid } = tx.run(sql`INSERT INTO family_chat_turns
          (family_id, author_id, question, answer, created_at)
          VALUES (${familyId}, ${userId}, ${question}, ${answer}, ${createdAt})`)
        if (requestId) {
          tx.run(sql`INSERT INTO family_chat_turn_requests (family_id, request_id, turn_id)
            VALUES (${familyId}, ${requestId}, ${lastInsertRowid})
            ON CONFLICT (family_id, request_id) DO UPDATE SET turn_id = excluded.turn_id`)
        }
        return { id: Number(lastInsertRowid), familyId, createdAt }
      }, write)
    },
    currentUserId: userId,
  }
}

const createSchema = z.strictObject({ name: familyName })
const invitationSchema = z.strictObject({ email })
const acceptSchema = z.strictObject({ token: tokenSchema })
const roleSchemaBody = z.strictObject({ role: roleSchema })
const memberParams = z.strictObject({ userId: z.string().min(1).max(256) })
const joinRequestParams = z.strictObject({ requestId: z.uuid() })
const familyErrorStatus: Record<FamilyErrorCode, number> = {
  FAMILY_NOT_FOUND: 404,
  FAMILY_INVALID_INPUT: 400,
  FAMILY_EXISTS: 409,
  FAMILY_LAST_OWNER: 409,
  FAMILY_INVALID_INVITATION: 400,
  FAMILY_INVITATION_EMAIL_MISMATCH: 403,
  FAMILY_INVITATION_USED: 409,
  FAMILY_TURN_UNCONFIRMED: 409,
  PROFILE_CONFIRMATION_REQUIRED: 400,
}

export function familyInput<T>(schema: z.ZodType<T>, value: unknown): T {
  const parsed = schema.safeParse(value)
  if (!parsed.success) throw new FamilyError('FAMILY_INVALID_INPUT')
  return parsed.data
}

export function registerFamilyRoutes<Server extends RawServerDefault | HttpsServer>(
  app: FastifyInstance<Server>,
  store: Store,
  getIdentity: (request: FastifyRequest) => Promise<Identity>,
) {
  const run = async (request: FastifyRequest, reply: FastifyReply, action: (identity: Identity) => unknown) => {
    try {
      return await action(await getIdentity(request))
    } catch (error) {
      if (!(error instanceof FamilyError)) throw error
      reply.code(familyErrorStatus[error.code])
      return { error: { code: error.code, message: messages.apiErrors[error.code] } }
    }
  }
  app.get('/api/family', (request, reply) => run(request, reply, (identity) => familyDomain(store, identity).get()))
  app.post('/api/family', (request, reply) => run(request, reply, (identity) => {
    const input = familyInput(createSchema, request.body)
    reply.code(201)
    return familyDomain(store, identity).create(input.name)
  }))
  app.patch('/api/family', (request, reply) => run(request, reply, (identity) => {
    const input = familyInput(createSchema, request.body)
    return familyDomain(store, identity).rename(input.name)
  }))
  app.post('/api/family/invitations', (request, reply) => run(request, reply, (identity) => {
    const input = familyInput(invitationSchema, request.body)
    reply.code(201)
    return familyDomain(store, identity).invite(input.email)
  }))
  app.post('/api/family/invitations/accept', (request, reply) => run(request, reply, (identity) => {
    const input = familyInput(acceptSchema, request.body)
    const accepted = familyDomain(store, identity).accept(input.token)
    if (accepted.joinRequest) reply.code(202)
    return accepted
  }))
  app.get('/api/family/join-requests', (request, reply) => run(request, reply, (identity) =>
    familyDomain(store, identity).joinRequests()))
  app.post('/api/family/join-requests/:requestId/approve', (request, reply) => run(request, reply, (identity) => {
    const params = familyInput(joinRequestParams, request.params)
    return familyDomain(store, identity).approveJoinRequest(params.requestId)
  }))
  app.delete('/api/family/join-requests/:requestId', (request, reply) => run(request, reply, (identity) => {
    const params = familyInput(joinRequestParams, request.params)
    familyDomain(store, identity).rejectJoinRequest(params.requestId)
    return reply.code(204).send()
  }))
  app.patch('/api/family/members/:userId', (request, reply) => run(request, reply, (identity) => {
    const params = familyInput(memberParams, request.params)
    const body = familyInput(roleSchemaBody, request.body)
    return familyDomain(store, identity).setRole(params.userId, body.role)
  }))
  app.delete('/api/family/members/:userId', (request, reply) => run(request, reply, (identity) => {
    const params = familyInput(memberParams, request.params)
    familyDomain(store, identity).remove(params.userId)
    return reply.code(204).send()
  }))
  app.delete('/api/family/membership', (request, reply) => run(request, reply, (identity) => {
    familyDomain(store, identity).leave()
    return reply.code(204).send()
  }))
  app.delete('/api/profile', (request, reply) => run(request, reply, (identity) => {
    const body = z.strictObject({ confirm: z.literal(true) }).safeParse(request.body)
    familyDomain(store, identity).deleteProfile(body.success && body.data.confirm)
    return reply.code(204).send()
  }))
}

export { familyErrorStatus }
