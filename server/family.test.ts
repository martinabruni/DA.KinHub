import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { sql } from 'drizzle-orm'
import { afterEach, expect, it, vi } from 'vitest'
import { createChatApp } from './chat.js'
import type { ChatAgent } from './agent/agent.js'
import { AuthError, type TokenVerifier } from './auth.js'
import { DEMO_FAMILY_IDS, openStore, seedDemo, type Store } from './mcp/store.js'

const tenantId = 'c3b4df80-5416-4b13-bd27-dfe9c431a7f3'
const users = {
  owner: '173ef031-7383-43ae-8d55-25a4b082b5d7',
  member: '384ba39b-4ffb-475b-98b7-60335fb5f5f8',
  guest: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
  applicant: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
}
type User = keyof typeof users
const id = (user: User) => `${tenantId}:${users[user]}`
const emails = {
  owner: 'owner@example.test',
  member: 'member@example.test',
  guest: 'guest@example.test',
  applicant: 'applicant@example.test',
}

const cleanup: Array<() => void | Promise<void>> = []
afterEach(async () => {
  for (const close of cleanup.splice(0).reverse()) await close()
})
function setup(
  store: Store,
  answerImplementation: ChatAgent['answer'] = async () => 'Risposta condivisa',
  webRoot?: string,
) {
  const answer = vi.fn<ChatAgent['answer']>(answerImplementation)
  const verifyChat: TokenVerifier = async (token) => {
    if (token === 'signed-unverified' || token === 'signed-unverified-applicant') {
      const user = token === 'signed-unverified' ? 'guest' : 'applicant'
      return { tenantId, objectId: users[user], displayName: user }
    }
    const user = (Object.keys(users) as User[]).find((candidate) => token === `signed-${candidate}`)
    if (!user) throw new AuthError('UNAUTHENTICATED')
    return {
      tenantId,
      objectId: users[user],
      displayName: user,
      verifiedEmail: emails[user],
    }
  }
  const app = createChatApp({
    store,
    auth: {
      publicConfig: { strategy: 'entra', tenantId, clientId: 'frontend', chatScope: 'Chat.Access' },
      verifyChat,
      async verifyMcp() { throw new Error('Not used') },
      async delegate() { return { token: 'delegated' } },
    },
    agent: { answer },
    webRoot,
  })
  cleanup.push(() => app.close())
  const request = (
    method: 'GET' | 'POST' | 'PATCH' | 'DELETE',
    url: string,
    user?: User | 'unverified' | 'unverifiedApplicant',
    payload?: object,
  ) => {
    const token = user === 'unverified' ? 'signed-unverified'
      : user === 'unverifiedApplicant' ? 'signed-unverified-applicant'
        : user ? `signed-${user}` : undefined
    return app.inject({ method, url, headers: token ? { authorization: `Bearer ${token}` } : undefined, payload })
  }
  return { request, answer, app }
}

function newStore() {
  const store = openStore(':memory:')
  cleanup.push(() => store.close())
  return store
}

it('serve deep link SPA e inviti legacy solo sulle route GET consentite', async () => {
  const store = newStore()
  const dir = mkdtempSync(join(tmpdir(), 'kinhub-webroot-'))
  cleanup.push(() => rmSync(dir, { recursive: true, force: true }))
  const html = '<!doctype html><html><body>KinHub SPA entry fixture</body></html>'
  writeFileSync(join(dir, 'index.html'), html, 'utf8')
  const { request, app } = setup(store, undefined, dir)

  for (const path of [
    '/settings',
    '/settings/',
    '/settings/family',
    '/settings/family/',
    '/settings/preferences',
    '/settings/preferences/',
    '/settings/delete-profile',
    '/settings/delete-profile/',
    '/invites',
    '/invites/',
    '/invites/browser-compatibility-fixture',
    '/invites/browser-compatibility-fixture/',
  ]) {
    const response = await request('GET', path)
    expect(response.statusCode, path).toBe(200)
    expect(response.headers['content-type'], path).toContain('text/html')
    expect(response.body, path).toBe(html)
    expect(response.headers['cache-control'], path).toBe('no-store')
    expect(response.headers['referrer-policy'], path).toBe('no-referrer')
    expect(response.body).not.toContain('browser-compatibility-fixture')
  }

  expect((await request('POST', '/settings/family')).statusCode).toBe(404)
  expect((await app.inject({ method: 'HEAD', url: '/settings/family' })).statusCode).toBe(404)
  for (const path of ['/api/unknown-family-route', '/not-a-spa-route', '/assets/missing.js']) {
    const response = await request('GET', path)
    expect(response.statusCode, path).toBe(404)
    expect(response.body, path).not.toContain('KinHub SPA entry fixture')
  }
})

it('migra un database legacy senza inferire ownership o consentire self-claim', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'kinhub-family-'))
  const path = join(dir, 'legacy.sqlite')
  cleanup.push(() => rmSync(dir, { recursive: true, force: true }))
  const legacy = new DatabaseSync(path)
  legacy.exec(`
    PRAGMA foreign_keys = ON;
    CREATE TABLE families (id TEXT PRIMARY KEY NOT NULL, name TEXT NOT NULL);
    CREATE TABLE members (family_id TEXT NOT NULL REFERENCES families(id), user_id TEXT NOT NULL, name TEXT NOT NULL, UNIQUE(family_id, user_id));
    CREATE TABLE shopping_items (id TEXT PRIMARY KEY NOT NULL, family_id TEXT NOT NULL REFERENCES families(id), name TEXT NOT NULL, position INTEGER NOT NULL);
    CREATE TABLE schema_migrations (version INTEGER PRIMARY KEY NOT NULL);
    INSERT INTO families VALUES ('legacy-home', 'Famiglia storica');
    INSERT INTO members VALUES ('legacy-home', '${id('owner')}', 'Proprietario storico');
    INSERT INTO members VALUES ('legacy-home', '${id('member')}', 'Membro storico');
    INSERT INTO shopping_items VALUES ('legacy-item', 'legacy-home', 'Pane', 1);
  `)
  legacy.close()
  const store = openStore(path)
  cleanup.push(() => store.close())
  const { request } = setup(store)
  const legacyFamily = await request('GET', '/api/family', 'member')
  expect(legacyFamily.json().family).toMatchObject({
    id: 'legacy-home', ownershipSetupRequired: true, myRole: 'member',
  })
  expect((await request('POST', '/api/family/claim-ownership', 'member', {})).statusCode).toBe(404)
  expect((await request('POST', '/api/family/claim-ownership', 'owner', {})).statusCode).toBe(404)
  expect((await request('GET', '/api/family', 'member')).json().family).toMatchObject({
    id: 'legacy-home', ownershipSetupRequired: true, myRole: 'member',
  })
  expect(store.db.get(sql`SELECT id FROM lists WHERE legacy_readonly = 1`)).toBeDefined()
  expect(store.db.get(sql`SELECT id FROM list_items WHERE id = 'legacy-item'`)).toBeDefined()
  expect(store.db.get(sql`SELECT role FROM members WHERE user_id = ${id('member')}`)).toMatchObject({ role: 'member' })
  store.db.run(sql`INSERT INTO family_invitations
    (id, family_id, email, token_hash, expires_at, created_at, created_by)
    VALUES ('legacy-invite', 'legacy-home', ${emails.guest}, 'legacy-hash',
      '2099-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z', ${id('owner')})`)
  expect((await request('DELETE', '/api/family/membership', 'member')).statusCode).toBe(204)
  expect((await request('GET', '/api/family', 'member')).json()).toEqual({ family: null })
  expect((await request('DELETE', '/api/family/membership', 'owner')).statusCode).toBe(204)
  expect(store.db.get(sql`SELECT user_id FROM members WHERE family_id = 'legacy-home'`)).toBeUndefined()
  expect(store.db.get(sql`SELECT id FROM families WHERE id = 'legacy-home'`)).toBeDefined()
  expect(store.db.get(sql`SELECT id FROM family_invitations WHERE id = 'legacy-invite'`)).toBeUndefined()
  expect(store.db.get(sql`SELECT id FROM shopping_items WHERE id = 'legacy-item'`)).toBeDefined()
  expect(store.db.get(sql`SELECT id FROM lists WHERE family_id = 'legacy-home' AND legacy_readonly = 1`)).toBeDefined()
  expect(store.db.get(sql`SELECT id FROM list_items WHERE id = 'legacy-item'`)).toBeDefined()
})

it('eliminazione profilo lascia in piedi i riferimenti legacy non-cascade', async () => {
  const store = newStore()
  const { request } = setup(store)
  const created = await request('POST', '/api/family', 'owner', { name: 'Famiglia storica' })
  const familyId = created.json().family.id
  store.db.run(sql`INSERT INTO shopping_items (id, family_id, name, position)
    VALUES ('historic-shopping', ${familyId}, 'Pane', 1)`)
  store.db.run(sql`INSERT INTO lists (id, name, family_id, legacy_readonly)
    VALUES ('historic-list', 'Lista storica', ${familyId}, 1)`)
  store.db.run(sql`INSERT INTO list_items (id, list_id, text, position)
    VALUES ('historic-list-item', 'historic-list', 'Latte', 1)`)

  expect((await request('DELETE', '/api/profile', 'owner', { confirm: true })).statusCode).toBe(204)
  expect(store.db.get(sql`SELECT user_id FROM members WHERE family_id = ${familyId}`)).toBeUndefined()
  expect(store.db.get(sql`SELECT id FROM families WHERE id = ${familyId}`)).toBeDefined()
  expect(store.db.get(sql`SELECT id FROM shopping_items WHERE id = 'historic-shopping'`)).toBeDefined()
  expect(store.db.get(sql`SELECT id FROM lists WHERE id = 'historic-list'`)).toBeDefined()
  expect(store.db.get(sql`SELECT id FROM list_items WHERE id = 'historic-list-item'`)).toBeDefined()
})

it('crea famiglia, lega inviti a email verificata, e protegge ruoli e ultimo owner', async () => {
  const store = newStore()
  const { request } = setup(store)
  expect((await request('GET', '/api/family', 'guest')).json()).toEqual({ family: null })
  const created = await request('POST', '/api/family', 'owner', { name: '  Casa Rossi  ' })
  expect(created.statusCode).toBe(201)
  expect(created.json().family).toMatchObject({ name: 'Casa Rossi', myRole: 'owner' })
  expect((await request('POST', '/api/family', 'owner', { name: 'Seconda' })).statusCode).toBe(409)
  const renamed = await request('PATCH', '/api/family', 'owner', { name: '  Casa Bianchi  ' })
  expect(renamed.statusCode).toBe(200)
  expect(renamed.json().family).toMatchObject({ id: created.json().family.id, name: 'Casa Bianchi', myRole: 'owner' })
  expect((await request('GET', '/api/family', 'owner')).json().family.name).toBe('Casa Bianchi')
  expect((await request('PATCH', '/api/family', 'member', { name: 'Nope' })).statusCode).toBe(403)
  expect((await request('PATCH', '/api/family', 'guest', { name: 'Nope' })).statusCode).toBe(403)
  expect((await request('PATCH', '/api/family', 'owner', { name: '  ' })).statusCode).toBe(400)

  const invite = await request('POST', '/api/family/invitations', 'owner', { email: emails.member })
  expect(invite.statusCode).toBe(201)
  expect(invite.json().invitation.url).toBe(`/invites#token=${encodeURIComponent(invite.json().invitation.token)}`)
  expect((await request('POST', '/api/family/invitations/accept', 'guest', {
    token: invite.json().invitation.token,
  })).statusCode).toBe(403)
  expect((await request('POST', '/api/family/invitations/accept', undefined, {
    token: invite.json().invitation.token,
  })).statusCode).toBe(401)
  const pendingRequest = await request('POST', '/api/family/invitations/accept', 'unverified', {
    token: invite.json().invitation.token,
  })
  expect(pendingRequest.statusCode).toBe(202)
  expect(pendingRequest.json()).toMatchObject({ family: null, joinRequest: { status: 'pending' } })
  expect((await request('GET', '/api/family', 'guest')).json()).toEqual({ family: null })
  const pending = (await request('GET', '/api/family/join-requests', 'owner')).json().requests[0]
  expect(pending).toMatchObject({ userId: id('guest'), invitedEmail: emails.member, verifiedEmail: null })
  expect((await request('POST', `/api/family/join-requests/${pending.id}/approve`, 'owner')).statusCode).toBe(200)
  const approvedFamily = (await request('GET', '/api/family', 'guest')).json().family
  expect(approvedFamily.myRole).toBe('member')
  expect(approvedFamily.members.find((member: { id: string }) => member.id === id('guest')).email).toBe(emails.member)
  const memberInvite = await request('POST', '/api/family/invitations', 'owner', { email: emails.member })
  const accepted = await request('POST', '/api/family/invitations/accept', 'member', {
    token: memberInvite.json().invitation.token,
  })
  expect(accepted.statusCode).toBe(200)
  expect(accepted.json().family.members).toHaveLength(3)
  expect((await request('PATCH', '/api/family', 'member', { name: 'Nope' })).statusCode).toBe(403)
  expect((await request('POST', '/api/family/invitations/accept', 'member', {
    token: memberInvite.json().invitation.token,
  })).statusCode).toBe(200)
  expect((await request('PATCH', `/api/family/members/${id('member')}`, 'owner', { role: 'owner' })).statusCode).toBe(200)
  expect((await request('PATCH', `/api/family/members/${id('owner')}`, 'member', { role: 'member' })).statusCode).toBe(200)
  expect((await request('PATCH', `/api/family/members/${id('member')}`, 'member', { role: 'member' })).statusCode).toBe(409)
  expect((await request('PATCH', `/api/family/members/${id('owner')}`, 'owner', { role: 'member' })).statusCode).toBe(403)
})

it('seedDemo conserva una rinomina e mantiene i controlli di appartenenza', async () => {
  const store = newStore()
  seedDemo(store, { tenantId, firstUserId: users.owner, secondUserId: users.member })
  const { request } = setup(store)
  const renamed = await request('PATCH', '/api/family', 'owner', { name: 'Famiglia rinominata' })
  expect(renamed.statusCode).toBe(200)
  seedDemo(store, { tenantId, firstUserId: users.owner, secondUserId: users.member })
  expect(store.db.get(sql`SELECT name FROM families WHERE id = ${DEMO_FAMILY_IDS.first}`))
    .toMatchObject({ name: 'Famiglia rinominata' })

  const conflicting = newStore()
  conflicting.db.run(sql`INSERT INTO families (id, name) VALUES ('other-family', 'Altro nucleo')`)
  conflicting.db.run(sql`INSERT INTO members (family_id, user_id, name, role)
    VALUES ('other-family', ${id('guest')}, 'Guest', 'member')`)
  expect(() => seedDemo(conflicting, {
    tenantId,
    firstUserId: users.guest,
    secondUserId: users.member,
  })).toThrow('Demo user is already bound to another family')
})

it('protegge leave e rimozione, revoca subito la chat famiglia e conserva le chat private', async () => {
  const store = newStore()
  const { request } = setup(store)
  await request('POST', '/api/family', 'owner', { name: 'Casa' })

  const inviteMember = await request('POST', '/api/family/invitations', 'owner', { email: emails.member })
  expect((await request('POST', '/api/family/invitations/accept', 'member', {
    token: inviteMember.json().invitation.token,
  })).statusCode).toBe(200)
  const inviteGuest = await request('POST', '/api/family/invitations', 'owner', { email: emails.guest })
  expect((await request('POST', '/api/family/invitations/accept', 'guest', {
    token: inviteGuest.json().invitation.token,
  })).statusCode).toBe(200)

  const ownerPrivate = await request('POST', '/api/chats', 'owner', { title: 'Privata owner' })
  const memberPrivate = await request('POST', '/api/chats', 'member', { title: 'Privata member' })
  const guestPrivate = await request('POST', '/api/chats', 'guest', { title: 'Privata guest' })
  expect((await request('GET', memberPrivate.headers.location!, 'owner')).statusCode).toBe(404)

  expect((await request('DELETE', '/api/family/membership', 'owner')).statusCode).toBe(409)
  expect((await request('DELETE', `/api/family/members/${id('owner')}`, 'owner')).statusCode).toBe(403)
  expect((await request('DELETE', `/api/family/members/${id('guest')}`, 'member')).statusCode).toBe(403)

  expect((await request('DELETE', `/api/family/members/${id('guest')}`, 'owner')).statusCode).toBe(204)
  expect((await request('GET', '/api/family/chat', 'guest')).statusCode).toBe(404)
  expect((await request('GET', guestPrivate.headers.location!, 'guest')).statusCode).toBe(200)
  expect((await request('GET', guestPrivate.headers.location!, 'owner')).statusCode).toBe(404)

  expect((await request('DELETE', '/api/family/membership', 'member')).statusCode).toBe(204)
  expect((await request('GET', '/api/family/chat', 'member')).statusCode).toBe(404)
  expect((await request('GET', memberPrivate.headers.location!, 'member')).statusCode).toBe(200)
  expect((await request('GET', ownerPrivate.headers.location!, 'owner')).statusCode).toBe(200)
  expect((await request('GET', ownerPrivate.headers.location!, 'member')).statusCode).toBe(404)
  expect((await request('GET', '/api/family', 'owner')).json().family.myRole).toBe('owner')
})

it('elimina il profilo dell’unico membro chiudendo la sola famiglia e i suoi dati condivisi', async () => {
  const store = newStore()
  const { request } = setup(store)
  const created = await request('POST', '/api/family', 'owner', { name: 'Solo owner' })
  const familyId = created.json().family.id
  const otherFamily = await request('POST', '/api/family', 'guest', { name: 'Altro nucleo' })
  const invitation = await request('POST', '/api/family/invitations', 'owner', { email: emails.member })
  const ownerPrivate = await request('POST', '/api/chats', 'owner', { title: 'Privata owner' })
  const guestPrivate = await request('POST', '/api/chats', 'guest', { title: 'Privata guest' })
  store.db.run(sql`INSERT INTO lists (id, name, owner_id)
    VALUES ('guest-private-list', 'Lista guest', ${id('guest')})`)
  store.db.run(sql`INSERT INTO family_chat_turns (family_id, author_id, question, answer, created_at)
    VALUES (${familyId}, ${id('guest')}, 'Storico condiviso', 'Risposta', '2026-01-01T00:00:00.000Z')`)

  expect((await request('DELETE', '/api/profile', 'owner', { confirm: false })).statusCode).toBe(400)
  expect(store.db.get(sql`SELECT id FROM families WHERE id = ${familyId}`)).toBeDefined()
  expect((await request('DELETE', '/api/profile', 'owner', { confirm: true })).statusCode).toBe(204)

  expect(store.db.get(sql`SELECT id FROM families WHERE id = ${familyId}`)).toBeUndefined()
  expect(store.db.get(sql`SELECT id FROM family_invitations WHERE id = ${invitation.json().invitation.id}`)).toBeUndefined()
  expect(store.db.get(sql`SELECT id FROM family_chat_turns WHERE family_id = ${familyId}`)).toBeUndefined()
  expect(store.db.get(sql`SELECT id FROM chats WHERE owner_id = ${id('owner')}`)).toBeUndefined()
  expect((await request('GET', guestPrivate.headers.location!, 'guest')).statusCode).toBe(200)
  expect(store.db.get(sql`SELECT id FROM lists WHERE id = 'guest-private-list'`)).toBeDefined()
  expect((await request('GET', '/api/family', 'guest')).json().family.id).toBe(otherFamily.json().family.id)
})

it('blocca l’eliminazione dell’unico owner se restano membri e la consente dopo promozione', async () => {
  const store = newStore()
  const { request } = setup(store)
  await request('POST', '/api/family', 'owner', { name: 'Casa condivisa' })
  const invitation = await request('POST', '/api/family/invitations', 'owner', { email: emails.member })
  await request('POST', '/api/family/invitations/accept', 'member', {
    token: invitation.json().invitation.token,
  })
  const pendingInvitation = await request('POST', '/api/family/invitations', 'owner', { email: emails.guest })

  expect((await request('DELETE', '/api/profile', 'owner', { confirm: true })).statusCode).toBe(409)
  expect((await request('PATCH', `/api/family/members/${id('member')}`, 'owner', { role: 'owner' })).statusCode).toBe(200)
  expect((await request('DELETE', '/api/profile', 'owner', { confirm: true })).statusCode).toBe(204)
  expect(store.db.get(sql`SELECT id FROM family_invitations WHERE id = ${pendingInvitation.json().invitation.id}`))
    .toBeUndefined()
  const remaining = (await request('GET', '/api/family', 'member')).json().family
  expect(remaining).toMatchObject({ name: 'Casa condivisa', myRole: 'owner', members: [{ id: id('member'), role: 'owner' }] })
})

it('rimuove la richiesta pendente e l’invito consumato quando viene cancellato il richiedente', async () => {
  const store = newStore()
  const { request } = setup(store)
  await request('POST', '/api/family', 'owner', { name: 'Casa richiesta' })
  const invitation = await request('POST', '/api/family/invitations', 'owner', { email: emails.guest })
  const accepted = await request('POST', '/api/family/invitations/accept', 'unverified', {
    token: invitation.json().invitation.token,
  })
  expect(accepted.statusCode).toBe(202)
  const requestId = accepted.json().joinRequest.id
  const invitationId = invitation.json().invitation.id
  const otherInvitation = await request('POST', '/api/family/invitations', 'owner', { email: emails.applicant })
  const otherAccepted = await request('POST', '/api/family/invitations/accept', 'unverifiedApplicant', {
    token: otherInvitation.json().invitation.token,
  })
  expect(otherAccepted.statusCode).toBe(202)
  const otherRequestId = otherAccepted.json().joinRequest.id
  expect(store.db.get(sql`SELECT id FROM family_join_requests WHERE id = ${requestId}`)).toBeDefined()

  expect((await request('DELETE', '/api/profile', 'unverified', { confirm: true })).statusCode).toBe(204)
  expect(store.db.get(sql`SELECT id FROM family_join_requests WHERE id = ${requestId}`)).toBeUndefined()
  expect(store.db.get(sql`SELECT id FROM family_invitations WHERE id = ${invitationId}`)).toBeUndefined()
  expect(store.db.get(sql`SELECT id FROM family_join_requests WHERE id = ${otherRequestId}`)).toBeDefined()
  expect(store.db.get(sql`SELECT id FROM family_invitations WHERE id = ${otherInvitation.json().invitation.id}`)).toBeDefined()
  expect((await request('GET', '/api/family/join-requests', 'owner')).json().requests)
    .toMatchObject([{ id: otherRequestId, userId: id('applicant') }])
  expect((await request('POST', '/api/family/invitations/accept', 'unverified', {
    token: invitation.json().invitation.token,
  })).statusCode).toBe(400)
})

it('isola la chat famiglia, consente scrittura ai membri, revoca accesso e cancella solo risorse proprie', async () => {
  const store = newStore()
  const { request, answer } = setup(store)
  const created = await request('POST', '/api/family', 'owner', { name: 'Casa' })
  const invite = await request('POST', '/api/family/invitations', 'owner', { email: emails.member })
  await request('POST', '/api/family/invitations/accept', 'member', { token: invite.json().invitation.token })
  const privateChat = await request('POST', '/api/chats', 'owner', { title: 'Privata' })

  expect((await request('GET', '/api/family/chat', 'guest')).statusCode).toBe(404)
  const sent = await request('POST', '/api/family/chat/messages', 'member', {
    message: 'Aggiungo un dettaglio', requestId: '12121212-1212-4212-8212-121212121212',
  })
  expect(sent.statusCode).toBe(200)
  expect(sent.json()).toMatchObject({
    answer: 'Risposta condivisa',
    chat: { familyId: created.json().family.id, messages: [
      { author: 'user', authorId: id('member'), text: 'Aggiungo un dettaglio' },
      { author: 'assistant', text: 'Risposta condivisa' },
    ] },
  })
  expect(answer.mock.calls[0]?.[2]?.toolAllowlist).toEqual(['list_family_members'])
  expect((await request('GET', '/api/family/chat', 'owner')).json().messages).toHaveLength(2)
  expect((await request('GET', privateChat.headers.location!, 'member')).statusCode).toBe(404)
  expect(answer).toHaveBeenCalledTimes(1)

  store.db.run(sql`INSERT INTO lists (id, name, owner_id) VALUES ('member-list', 'Personale membro', ${id('member')})`)
  store.db.run(sql`INSERT INTO lists (id, name, owner_id) VALUES ('owner-list', 'Personale owner', ${id('owner')})`)
  expect((await request('DELETE', '/api/profile', 'member', { confirm: false })).statusCode).toBe(400)
  expect((await request('DELETE', '/api/profile', 'member', { confirm: true })).statusCode).toBe(204)
  expect(store.db.get(sql`SELECT id FROM lists WHERE id = 'member-list'`)).toBeUndefined()
  expect(store.db.get(sql`SELECT id FROM lists WHERE id = 'owner-list'`)).toBeDefined()
  expect((await request('GET', '/api/family/chat', 'member')).statusCode).toBe(404)
  expect((await request('GET', '/api/family/chat', 'owner')).statusCode).toBe(200)
})

it('non persiste la risposta se l’accesso alla famiglia viene revocato durante il modello', async () => {
  const store = newStore()
  let markStarted!: () => void
  let releaseAnswer!: () => void
  const started = new Promise<void>((resolve) => { markStarted = resolve })
  const answerGate = new Promise<void>((resolve) => { releaseAnswer = resolve })
  const { request } = setup(store, async () => {
    markStarted()
    await answerGate
    return 'Risposta tardiva'
  })
  await request('POST', '/api/family', 'owner', { name: 'Casa' })
  const invite = await request('POST', '/api/family/invitations', 'owner', { email: emails.member })
  await request('POST', '/api/family/invitations/accept', 'member', { token: invite.json().invitation.token })
  const pending = request('POST', '/api/family/chat/messages', 'member', { message: 'Messaggio in corso' })
  await started
  expect((await request('DELETE', `/api/family/members/${id('member')}`, 'owner')).statusCode).toBe(204)
  releaseAnswer()
  expect((await pending).statusCode).toBe(404)
  expect((await request('GET', '/api/family/chat', 'owner')).json().messages).toEqual([])
})
