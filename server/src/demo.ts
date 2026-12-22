// Builds data/demo.db with deterministic mock data.
import { existsSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';

const root = join(import.meta.dirname, '..', '..');
const dbFile = join(root, 'data', 'demo.db');
for (const f of [dbFile, `${dbFile}-wal`, `${dbFile}-shm`]) if (existsSync(f)) rmSync(f);
process.env.DEMO = '1';
process.env.BUDGET_DB = dbFile;
const { db } = await import('./db.ts');
const { seedDemo } = await import('./demo-data.ts');

seedDemo(JSON.parse(readFileSync(join(root, 'config', 'seed-config.example.json'), 'utf8')));
const c = db.prepare('SELECT COUNT(*) AS n, SUM(is_dup) AS d, SUM(grp=\'Other\') AS o FROM records').get() as { n: number; d: number; o: number };
const accounts = db.prepare('SELECT COUNT(*) AS n FROM accounts').get() as { n: number };
console.log(`demo.db: ${c.n} records, ${c.d} duplicates, ${c.o} unclassified, ${accounts.n} accounts`);
