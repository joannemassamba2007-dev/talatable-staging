import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { buildSeedDatabase } from './seed.ts';
import type { AppDatabase, AppNotification, AuditLog, NotificationCategory } from '../shared/types.ts';

const DATA_DIR = path.resolve(process.cwd(), 'data');
const STORE_PATH = path.join(DATA_DIR, 'store.json');

let dbState: AppDatabase | null = null;
let txQueue: Promise<unknown> = Promise.resolve();

function normalizeDatabase(raw: AppDatabase): AppDatabase {
  const db = raw as AppDatabase & {
    waiterAssignments?: AppDatabase['waiterAssignments'];
    notifications?: AppDatabase['notifications'];
  };
  if (!Array.isArray(db.waiterAssignments) || !Array.isArray(db.notifications)) {
    const seeded = buildSeedDatabase();
    if (!Array.isArray(db.waiterAssignments)) {
      db.waiterAssignments = seeded.waiterAssignments;
    }
    if (!Array.isArray(db.notifications)) {
      db.notifications = seeded.notifications;
    }
  }
  for (const r of db.restaurants ?? []) {
    if (typeof r.settings.allowSharedCart !== 'boolean') {
      r.settings.allowSharedCart = true;
    }
    if (!Number.isInteger(r.settings.taxRateBps)) {
      r.settings.taxRateBps = 0;
    }
  }
  for (const b of db.bills ?? []) {
    if (!Number.isInteger(b.taxXaf)) {
      b.taxXaf = 0;
    }
  }
  for (const inv of db.invoices ?? []) {
    if (!inv.status) inv.status = 'issued';
    if (!Number.isInteger(inv.taxXaf)) inv.taxXaf = 0;
  }
  return db;
}

function loadDatabase(): AppDatabase {
  if (dbState) return dbState;
  try {
    if (fs.existsSync(STORE_PATH)) {
      const raw = fs.readFileSync(STORE_PATH, 'utf-8');
      dbState = normalizeDatabase(JSON.parse(raw) as AppDatabase);
      return dbState;
    }
  } catch (err) {
    console.warn('[store] Failed to read existing store, initializing seed:', err);
  }
  dbState = buildSeedDatabase();
  persistDatabase(dbState);
  return dbState;
}

function persistDatabase(data: AppDatabase): void {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
  const tmpPath = `${STORE_PATH}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(data, null, 2), 'utf-8');
  fs.renameSync(tmpPath, STORE_PATH);
}

export function getDb(): AppDatabase {
  return loadDatabase();
}

export function newId(prefix: string): string {
  return `${prefix}-${crypto.randomUUID().slice(0, 8)}`;
}

export function newOpaqueToken(prefix: string): string {
  return `${prefix}_${crypto.randomBytes(12).toString('hex')}`;
}

export function newJoinCode(): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let out = '';
  const bytes = crypto.randomBytes(6);
  for (let i = 0; i < 6; i++) {
    out += chars[bytes[i] % chars.length];
  }
  return out;
}

/**
 * Serialized atomic transaction mutex with full snapshot rollback on failure.
 * Guarantees anti-overselling and payment serialization (§26 & §36).
 */
export function withTransaction<T>(
  mutator: (db: AppDatabase) => T | Promise<T>
): Promise<T> {
  const run = async (): Promise<T> => {
    const current = loadDatabase();
    const rollbackSnapshot = JSON.stringify(current);
    try {
      const result = await mutator(current);
      persistDatabase(current);
      return result;
    } catch (err) {
      dbState = JSON.parse(rollbackSnapshot) as AppDatabase;
      throw err;
    }
  };
  const next = txQueue.then(run, run);
  txQueue = next.catch(() => undefined);
  return next;
}

export function appendAuditLog(
  db: AppDatabase,
  entry: Omit<AuditLog, 'id' | 'createdAt'>
): AuditLog {
  const log: AuditLog = {
    id: newId('aud'),
    createdAt: new Date().toISOString(),
    ...entry,
  };
  db.auditLogs.unshift(log);
  return log;
}

export function pushNotification(
  db: AppDatabase,
  entry: {
    restaurantId: string;
    tableSessionId?: string;
    category: NotificationCategory;
    title: string;
    message: string;
  }
): AppNotification {
  if (!Array.isArray(db.notifications)) db.notifications = [];
  const notif: AppNotification = {
    id: newId('ntf'),
    restaurantId: entry.restaurantId,
    tableSessionId: entry.tableSessionId,
    category: entry.category,
    title: entry.title,
    message: entry.message,
    readBy: [],
    createdAt: new Date().toISOString(),
  };
  db.notifications.unshift(notif);
  if (db.notifications.length > 200) {
    db.notifications.length = 200;
  }
  return notif;
}

