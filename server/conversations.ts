import { randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import type { ChatDetail, ChatMessage, ChatPerson, ChatProfile, ChatSummary, CreateChat, UpdateChat } from '../shared/conversations.js';
import { AuthError, type Identity } from './auth.js';
import type { Store } from './mcp/store.js';

export class ConversationError extends Error {
  constructor(readonly code: 'CHAT_NOT_FOUND' | 'INVALID_CHAT' | 'INVALID_CHAT_RECIPIENTS' | 'TURN_UNCONFIRMED') {
    super(code);
  }
}

type Db = Pick<Store['db'], 'all' | 'get' | 'run'>;
type Member = { id: string; name: string };
type ChatRow = Omit<ChatSummary, 'owner' | 'isOwned' | 'isShared' | 'sharedWith'>
  & { ownerId: string; ownerName: string | null; recipients: string };
type Turn = { id: number; question: string; answer: string; createdAt: string };

function person(id: string, name: string): ChatPerson {
  return { id, name, shortName: name.split(/\s+/, 1)[0] };
}

function membership(db: Db, userId: string) {
  const rows = db.all<{ familyId: string; name: string }>(sql`
    SELECT family_id AS familyId, name FROM members WHERE user_id = ${userId} LIMIT 2
  `);
  return rows.length === 1 ? rows[0] : undefined;
}

// The grant's foreign keys revoke access when either person leaves the family.
const visibleFrom = (userId: string) => sql`
  FROM chats c
  LEFT JOIN chat_shares viewer_share ON viewer_share.chat_id = c.id AND viewer_share.user_id = ${userId}
  WHERE (c.owner_id = ${userId} OR viewer_share.user_id IS NOT NULL)
`;

const summaryColumns = sql`
  c.id, c.title, c.topic, c.created_at AS createdAt, c.updated_at AS updatedAt,
  c.owner_id AS ownerId,
  COALESCE(
    (SELECT name FROM members WHERE user_id = c.owner_id AND family_id = viewer_share.family_id),
    (SELECT MIN(name) FROM members WHERE user_id = c.owner_id HAVING COUNT(*) = 1)
  ) AS ownerName,
  (
    SELECT json_group_array(json_object('id', m.user_id, 'name', m.name) ORDER BY m.name, m.user_id)
    FROM chat_shares s
    JOIN members m ON m.family_id = s.family_id AND m.user_id = s.user_id
    WHERE s.chat_id = c.id
  ) AS recipients
`;

function summary(row: ChatRow, viewer: ChatPerson): ChatSummary {
  const { ownerId, ownerName, recipients, ...chat } = row;
  const sharedWith = (JSON.parse(recipients) as Member[]).map(({ id, name }) => person(id, name));
  const isOwned = ownerId === viewer.id;
  const owner = person(ownerId, ownerName || (isOwned ? viewer.name : 'Utente'));
  return { ...chat, owner, isOwned, isShared: sharedWith.length > 0, sharedWith };
}

function readSummary(db: Db, viewer: ChatPerson, chatId: string) {
  const row = db.get<ChatRow>(sql`SELECT ${summaryColumns} ${visibleFrom(viewer.id)} AND c.id = ${chatId}`);
  if (!row) throw new ConversationError('CHAT_NOT_FOUND');
  return summary(row, viewer);
}

function requireOwner(db: Db, userId: string, chatId: string) {
  const chat = db.get<{ ownerId: string }>(sql`
    SELECT c.owner_id AS ownerId ${visibleFrom(userId)} AND c.id = ${chatId}
  `);
  if (!chat) throw new ConversationError('CHAT_NOT_FOUND');
  if (chat.ownerId !== userId) throw new AuthError('ACCESS_DENIED');
}

function replaceShares(db: Db, chatId: string, ownerId: string, recipients: string[]) {
  db.run(sql`DELETE FROM chat_shares WHERE chat_id = ${chatId}`);
  if (!recipients.length) return;

  const member = membership(db, ownerId);
  if (!member) throw new AuthError('ACCESS_DENIED');
  const { familyId } = member;
  const members = new Set(db.all<{ id: string }>(sql`
    SELECT user_id AS id FROM members WHERE family_id = ${familyId} AND user_id <> ${ownerId}
  `).map(({ id }) => id));
  if (recipients.some((id) => !members.has(id))) throw new ConversationError('INVALID_CHAT_RECIPIENTS');

  for (const id of recipients) {
    db.run(sql`INSERT INTO chat_shares (chat_id, family_id, owner_id, user_id)
      VALUES (${chatId}, ${familyId}, ${ownerId}, ${id})`);
  }
}

function turnMessages(turn: Turn, ownerId: string): [ChatMessage, ChatMessage] {
  const { id, question, answer, createdAt } = turn;
  return [
    { id: `${id}:user`, author: 'user', authorId: ownerId, text: question, createdAt },
    { id: `${id}:assistant`, author: 'assistant', authorId: null, text: answer, createdAt },
  ];
}

export function conversationsFor({ db }: Store, identity: Identity) {
  const userId = `${identity.tenantId}:${identity.objectId}`;
  const viewer = person(userId, identity.displayName || 'Utente');
  const write = { behavior: 'immediate' } as const;

  return {
    profile(): ChatProfile {
      return db.transaction((tx) => {
        const member = membership(tx, userId);
        const user = member ? person(userId, member.name) : viewer;
        const familyMembers = member ? tx.all<Member>(sql`
          SELECT user_id AS id, name FROM members
          WHERE family_id = ${member.familyId} AND user_id <> ${userId}
          ORDER BY name, user_id
        `).map(({ id, name }) => person(id, name)) : [];
        return { user, familyMembers };
      });
    },
    list(): ChatSummary[] {
      const rows = db.all<ChatRow>(sql`
        SELECT ${summaryColumns} ${visibleFrom(userId)} ORDER BY c.updated_at DESC, c.id
      `);
      return rows.map((row) => summary(row, viewer));
    },
    detail(chatId: string): Omit<ChatDetail, 'context'> {
      return db.transaction((tx) => {
        const chat = readSummary(tx, viewer, chatId);
        const turns = tx.all<Turn>(sql`
          SELECT id, question, answer, created_at AS createdAt FROM chat_turns WHERE chat_id = ${chatId} ORDER BY id
        `);
        return { ...chat, messages: turns.flatMap((turn) => turnMessages(turn, chat.owner.id)) };
      });
    },
    create({ title = 'Nuova chat', topic = 'ideas', sharedWithIds }: CreateChat): Omit<ChatDetail, 'context'> {
      return db.transaction((tx) => {
        const id = randomUUID();
        const now = new Date().toISOString();
        tx.run(sql`
          INSERT INTO chats (id, owner_id, title, topic, created_at, updated_at)
          VALUES (${id}, ${userId}, ${title}, ${topic}, ${now}, ${now})
        `);
        if (sharedWithIds?.length) replaceShares(tx, id, userId, sharedWithIds);
        return { ...readSummary(tx, viewer, id), messages: [] };
      }, write);
    },
    update(chatId: string, { title, topic, sharedWithIds }: UpdateChat): ChatSummary {
      return db.transaction((tx) => {
        requireOwner(tx, userId, chatId);
        if (sharedWithIds) replaceShares(tx, chatId, userId, sharedWithIds);
        tx.run(sql`
          UPDATE chats SET title = COALESCE(${title ?? null}, title), topic = COALESCE(${topic ?? null}, topic),
            updated_at = MAX(updated_at, ${new Date().toISOString()})
          WHERE id = ${chatId}
        `);
        return readSummary(tx, viewer, chatId);
      }, write);
    },
    delete(chatId: string) {
      db.transaction((tx) => {
        requireOwner(tx, userId, chatId);
        tx.run(sql`DELETE FROM chats WHERE id = ${chatId}`);
      }, write);
    },
    requireOwner(chatId: string) {
      requireOwner(db, userId, chatId);
    },
    replayTurn(chatId: string, requestId: string, question: string) {
      const request = db.get<Turn | { id: null }>(sql`
        SELECT t.id, t.question, t.answer, t.created_at AS createdAt
        FROM chat_turn_requests r LEFT JOIN chat_turns t ON t.id = r.turn_id
        WHERE r.chat_id = ${chatId} AND r.request_id = ${requestId}
      `);
      if (!request) return;
      if (request.id === null) throw new ConversationError('TURN_UNCONFIRMED');
      if (request.question !== question) throw new ConversationError('INVALID_CHAT');
      return { answer: request.answer, messages: turnMessages(request, userId) };
    },
    markTurnBeforeWrite(chatId: string, requestId: string) {
      db.transaction((tx) => {
        requireOwner(tx, userId, chatId);
        tx.run(sql`INSERT INTO chat_turn_requests (chat_id, request_id) VALUES (${chatId}, ${requestId})
          ON CONFLICT (chat_id, request_id) DO NOTHING`);
      }, write);
    },
    recordTurn(chatId: string, question: string, answer: string, requestId?: string): [ChatMessage, ChatMessage] {
      return db.transaction((tx) => {
        requireOwner(tx, userId, chatId);
        const createdAt = new Date().toISOString();
        const { lastInsertRowid } = tx.run(sql`
          INSERT INTO chat_turns (chat_id, question, answer, created_at) VALUES (${chatId}, ${question}, ${answer}, ${createdAt})
        `);
        if (requestId) tx.run(sql`
          INSERT INTO chat_turn_requests (chat_id, request_id, turn_id) VALUES (${chatId}, ${requestId}, ${lastInsertRowid})
          ON CONFLICT (chat_id, request_id) DO UPDATE SET turn_id = excluded.turn_id
        `);
        tx.run(sql`UPDATE chats SET updated_at = MAX(updated_at, ${createdAt}) WHERE id = ${chatId}`);
        return turnMessages({ id: Number(lastInsertRowid), question, answer, createdAt }, userId);
      }, write);
    },
  };
}
