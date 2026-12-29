import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { readSeedEnvironment } from './config.js';
import { openStore } from './mcp/store.js';

try {
  const env = readSeedEnvironment();
  mkdirSync(dirname(env.DATABASE_PATH), { recursive: true });
  const store = openStore(env.DATABASE_PATH);
  try {
    // Opening the store applies idempotent schema/data migrations only.
  } finally {
    store.close();
  }
  console.log('Database KinHub inizializzato.');
} catch (error) {
  const message = error instanceof Error && error.message.startsWith('Configurazione non valida:')
    ? error.message
    : 'Seed non riuscito. Controlla il percorso del database e le associazioni già presenti.';
  console.error(message);
  process.exitCode = 1;
}
