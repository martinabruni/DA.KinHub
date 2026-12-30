import { DatabaseSync } from 'node:sqlite'
import { createHash } from 'node:crypto'
import { drizzle } from 'drizzle-orm/node-sqlite'
import { sql } from 'drizzle-orm'

export type Store = ReturnType<typeof openStore>

/** Stable demo resource identifiers; callers may use them only when authorized by membership. */
export const DEMO_FAMILY_IDS = {
  first: 'family-demo-ada',
  second: 'family-demo-luca',
} as const

export function openStore(path: string) {
  const sqlite = new DatabaseSync(path)
  sqlite.exec('PRAGMA foreign_keys = ON')
  sqlite.exec('PRAGMA busy_timeout = 5000')
  const db = drizzle({ client: sqlite })
  db.run(sql`CREATE TABLE IF NOT EXISTS families (id TEXT PRIMARY KEY NOT NULL, name TEXT NOT NULL)`)
  db.run(sql`CREATE TABLE IF NOT EXISTS members (
    family_id TEXT NOT NULL REFERENCES families(id), user_id TEXT NOT NULL, name TEXT NOT NULL,
    role TEXT NOT NULL DEFAULT 'member' CHECK (role IN ('owner', 'member')),
    email TEXT, photo_url TEXT, UNIQUE(family_id, user_id)
  )`)
  db.run(sql`CREATE TABLE IF NOT EXISTS shopping_items (id TEXT PRIMARY KEY NOT NULL, family_id TEXT NOT NULL REFERENCES families(id), name TEXT NOT NULL, position INTEGER NOT NULL)`)
  db.run(sql`CREATE TABLE IF NOT EXISTS chats (
    id TEXT PRIMARY KEY NOT NULL,
    owner_id TEXT NOT NULL,
    title TEXT NOT NULL,
    topic TEXT NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    UNIQUE(id, owner_id)
  )`)
  db.run(sql`CREATE TABLE IF NOT EXISTS chat_shares (
    chat_id TEXT NOT NULL,
    family_id TEXT NOT NULL,
    owner_id TEXT NOT NULL,
    user_id TEXT NOT NULL,
    PRIMARY KEY (chat_id, user_id),
    CHECK (owner_id <> user_id),
    FOREIGN KEY (chat_id, owner_id) REFERENCES chats(id, owner_id) ON DELETE CASCADE,
    FOREIGN KEY (family_id, owner_id) REFERENCES members(family_id, user_id) ON DELETE CASCADE,
    FOREIGN KEY (family_id, user_id) REFERENCES members(family_id, user_id) ON DELETE CASCADE
  )`)
  db.run(sql`CREATE TABLE IF NOT EXISTS chat_turns (
    id INTEGER PRIMARY KEY,
    chat_id TEXT NOT NULL REFERENCES chats(id) ON DELETE CASCADE,
    question TEXT NOT NULL,
    answer TEXT NOT NULL,
    created_at TEXT NOT NULL
  )`)
  db.run(sql`CREATE INDEX IF NOT EXISTS chat_turns_chat_id ON chat_turns(chat_id, id)`)
  db.run(sql`CREATE TABLE IF NOT EXISTS chat_turn_requests (
    chat_id TEXT NOT NULL REFERENCES chats(id) ON DELETE CASCADE,
    request_id TEXT NOT NULL,
    turn_id INTEGER REFERENCES chat_turns(id) ON DELETE CASCADE,
    PRIMARY KEY (chat_id, request_id)
  )`)
  try {
  db.transaction((tx) => {
    tx.run(sql`CREATE TABLE IF NOT EXISTS schema_migrations (version INTEGER PRIMARY KEY NOT NULL)`)
    const memberColumns = new Set(
      tx.all<{ name: string }>(sql`PRAGMA table_info(members)`).map(({ name }) => name),
    )
    if (!memberColumns.has('role')) {
      tx.run(sql`ALTER TABLE members ADD COLUMN role TEXT NOT NULL DEFAULT 'member'
        CHECK (role IN ('owner', 'member'))`)
    }
    if (!memberColumns.has('email')) tx.run(sql`ALTER TABLE members ADD COLUMN email TEXT`)
    if (!memberColumns.has('photo_url')) tx.run(sql`ALTER TABLE members ADD COLUMN photo_url TEXT`)
    const familyColumns = new Set(
      tx.all<{ name: string }>(sql`PRAGMA table_info(families)`).map(({ name }) => name),
    )
    if (!familyColumns.has('legacy_unclaimed')) {
      tx.run(sql`ALTER TABLE families ADD COLUMN legacy_unclaimed INTEGER NOT NULL DEFAULT 0
        CHECK (legacy_unclaimed IN (0, 1))`)
    }
    tx.run(sql`CREATE TABLE IF NOT EXISTS lists (
      id TEXT PRIMARY KEY NOT NULL,
      name TEXT NOT NULL,
      owner_id TEXT,
      family_id TEXT REFERENCES families(id),
      legacy_readonly INTEGER NOT NULL DEFAULT 0 CHECK (legacy_readonly IN (0, 1)),
      UNIQUE(id, owner_id)
    )`)
    tx.run(sql`CREATE TABLE IF NOT EXISTS list_items (
      id TEXT PRIMARY KEY NOT NULL,
      list_id TEXT NOT NULL REFERENCES lists(id) ON DELETE CASCADE,
      text TEXT NOT NULL,
      position INTEGER NOT NULL,
      completed INTEGER NOT NULL DEFAULT 0 CHECK (completed IN (0, 1))
    )`)
    tx.run(sql`CREATE INDEX IF NOT EXISTS list_items_order ON list_items(list_id, position, id)`)
    tx.run(sql`CREATE TABLE IF NOT EXISTS list_shares (
      list_id TEXT NOT NULL,
      family_id TEXT NOT NULL,
      owner_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      PRIMARY KEY (list_id, user_id),
      CHECK (owner_id <> user_id),
      FOREIGN KEY (list_id, owner_id) REFERENCES lists(id, owner_id) ON DELETE CASCADE,
      FOREIGN KEY (family_id, owner_id) REFERENCES members(family_id, user_id) ON DELETE CASCADE,
      FOREIGN KEY (family_id, user_id) REFERENCES members(family_id, user_id) ON DELETE CASCADE
    )`)
    const migrated = tx.get<{ version: number }>(sql`SELECT version FROM schema_migrations WHERE version = 1`)
    if (!migrated) {
      const families = tx.all<{ family_id: string }>(
        sql`SELECT DISTINCT family_id FROM shopping_items ORDER BY family_id`,
      )
      for (const { family_id } of families) {
        const familyHash = createHash('sha256').update(family_id).digest('hex')
        const listId = `legacy-${familyHash}`
        tx.run(sql`INSERT INTO lists (id, name, family_id, legacy_readonly)
          VALUES (${listId}, 'Lista', ${family_id}, 1)`)
        tx.run(sql`INSERT INTO list_items (id, list_id, text, position, completed)
          SELECT id, ${listId}, name, position, 0 FROM shopping_items WHERE family_id = ${family_id}`)
      }
      tx.run(sql`UPDATE chats SET topic = 'lists' WHERE topic = 'groceries'`)
      tx.run(sql`INSERT INTO schema_migrations (version) VALUES (1)`)
    }
    const familiesMigration = tx.get<{ version: number }>(sql`SELECT version FROM schema_migrations WHERE version = 2`)
    if (!familiesMigration) {
      // Legacy rows carry no trustworthy ownership signal. Preserve them as members,
      // and mark their family for an explicit, authenticated ownership setup.
      tx.run(sql`UPDATE families SET legacy_unclaimed = 1
        WHERE EXISTS (SELECT 1 FROM members WHERE members.family_id = families.id)
          AND NOT EXISTS (SELECT 1 FROM members WHERE members.family_id = families.id AND members.role = 'owner')`)
      tx.run(sql`CREATE TABLE IF NOT EXISTS family_invitations (
        id TEXT PRIMARY KEY NOT NULL,
        family_id TEXT NOT NULL REFERENCES families(id) ON DELETE CASCADE,
        email TEXT NOT NULL,
        token_hash TEXT NOT NULL UNIQUE,
        expires_at TEXT NOT NULL,
        created_at TEXT NOT NULL,
        created_by TEXT NOT NULL,
        accepted_at TEXT,
        accepted_by TEXT
      )`)
      tx.run(sql`CREATE INDEX IF NOT EXISTS family_invitations_family
        ON family_invitations(family_id, created_at)`)
      tx.run(sql`CREATE TABLE IF NOT EXISTS family_join_requests (
        id TEXT PRIMARY KEY NOT NULL,
        family_id TEXT NOT NULL REFERENCES families(id) ON DELETE CASCADE,
        invitation_id TEXT NOT NULL REFERENCES family_invitations(id) ON DELETE CASCADE,
        user_id TEXT NOT NULL,
        name TEXT NOT NULL,
        verified_email TEXT,
        invited_email TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
        created_at TEXT NOT NULL,
        reviewed_at TEXT,
        reviewed_by TEXT,
        UNIQUE (invitation_id, user_id)
      )`)
      tx.run(sql`CREATE INDEX IF NOT EXISTS family_join_requests_pending
        ON family_join_requests(family_id, status, created_at)`)
      tx.run(sql`CREATE TABLE IF NOT EXISTS family_chat_turns (
        id INTEGER PRIMARY KEY,
        family_id TEXT NOT NULL REFERENCES families(id) ON DELETE CASCADE,
        author_id TEXT NOT NULL,
        question TEXT NOT NULL,
        answer TEXT NOT NULL,
        created_at TEXT NOT NULL
      )`)
      tx.run(sql`CREATE INDEX IF NOT EXISTS family_chat_turns_order
        ON family_chat_turns(family_id, id)`)
      tx.run(sql`CREATE TABLE IF NOT EXISTS family_chat_turn_requests (
        family_id TEXT NOT NULL REFERENCES families(id) ON DELETE CASCADE,
        request_id TEXT NOT NULL,
        turn_id INTEGER REFERENCES family_chat_turns(id) ON DELETE CASCADE,
        PRIMARY KEY (family_id, request_id)
      )`)
      tx.run(sql`INSERT INTO schema_migrations (version) VALUES (2)`)
    }
  }, { behavior: 'immediate' })
  } catch (error) {
    sqlite.close()
    throw error
  }

  return {
    db,
    close: () => sqlite.close(),
  }
}

/**
 * Seeds deterministic demo data atomically. A user already bound to the other
 * demo family is rejected rather than silently moved between families.
 */
export function seedDemo(
  store: { db: Pick<Store['db'], 'transaction'> },
  ids: { tenantId: string; firstUserId: string; secondUserId: string },
): void {
  const firstUserId = `${ids.tenantId}:${ids.firstUserId}`
  const secondUserId = `${ids.tenantId}:${ids.secondUserId}`
  if (firstUserId === secondUserId) throw new Error('Demo users must be distinct')

  store.db.transaction((tx) => {
    const expectedUserIds = new Set([firstUserId, secondUserId])
    const currentDemoMembers = tx.all<{ user_id: string }>(
      sql`SELECT user_id FROM members WHERE family_id IN (${DEMO_FAMILY_IDS.first}, ${DEMO_FAMILY_IDS.second})`,
    )
    if (currentDemoMembers.some((row) => !expectedUserIds.has(row.user_id))) {
      throw new Error('Demo families are already bound to different users')
    }

    const existing = tx.all<{ family_id: string; user_id: string }>(
      sql`SELECT family_id, user_id FROM members WHERE user_id IN (${firstUserId}, ${secondUserId})`,
    )
    for (const row of existing) {
      const expected = row.user_id === firstUserId ? DEMO_FAMILY_IDS.first : DEMO_FAMILY_IDS.second
      if (row.family_id !== expected) throw new Error('Demo user is already bound to another family')
    }

    tx.run(sql`INSERT OR IGNORE INTO families (id, name) VALUES
      (${DEMO_FAMILY_IDS.first}, 'Famiglia Ada'), (${DEMO_FAMILY_IDS.second}, 'Famiglia Luca')`)
    tx.run(sql`INSERT OR IGNORE INTO members (family_id, user_id, name, role) VALUES
      (${DEMO_FAMILY_IDS.first}, ${firstUserId}, 'Ada Rossi', 'owner'),
      (${DEMO_FAMILY_IDS.second}, ${secondUserId}, 'Luca Bianchi', 'owner')`)
    tx.run(sql`UPDATE members SET role = 'owner' WHERE
      (family_id = ${DEMO_FAMILY_IDS.first} AND user_id = ${firstUserId}) OR
      (family_id = ${DEMO_FAMILY_IDS.second} AND user_id = ${secondUserId})`)
    tx.run(sql`UPDATE families SET legacy_unclaimed = 0 WHERE id IN
      (${DEMO_FAMILY_IDS.first}, ${DEMO_FAMILY_IDS.second})`)
    tx.run(sql`INSERT OR IGNORE INTO lists (id, name, owner_id) VALUES
      ('demo-list-ada', 'Casa', ${firstUserId}), ('demo-list-luca', 'Personale', ${secondUserId})`)
    tx.run(sql`INSERT OR IGNORE INTO list_items (id, list_id, text, position, completed) VALUES
      ('demo-ada-item-1', 'demo-list-ada', 'Riordinare lo studio', 1, 0),
      ('demo-ada-item-2', 'demo-list-ada', 'Preparare il fine settimana', 2, 0),
      ('demo-luca-item-1', 'demo-list-luca', 'Sistemare il balcone', 1, 0),
      ('demo-luca-item-2', 'demo-list-luca', 'Chiamare il tecnico', 2, 0)`)
  })
}
