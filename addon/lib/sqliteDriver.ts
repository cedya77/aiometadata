// SPDX-License-Identifier: AGPL-3.0-or-later WITH AdditionRef-AIOMetadata-FSL-linking
// Copyright (C) 2021-2026 cedya77 and AIOMetadata contributors, see NOTICE

export interface SqliteRunResult {
  changes: number;
  lastInsertRowid: number | bigint;
}

export interface SqliteStatement {
  run(...params: any[]): SqliteRunResult;
  get(...params: any[]): any;
  all(...params: any[]): any[];
}

export interface SqliteDatabase {
  prepare(sql: string): SqliteStatement;
  exec(sql: string): unknown;
  pragma(source: string): unknown;
  transaction<F extends (...args: any[]) => any>(fn: F): F;
  close(): unknown;
}

export const sqliteDriverName = typeof process.versions.bun === 'string' ? 'bun:sqlite' : 'better-sqlite3';

// bun:sqlite returns BLOBs as Uint8Array; callers rely on better-sqlite3's Buffers.
function withBuffers(row: any): any {
  if (row === null) return undefined;
  for (const key in row) {
    const value = row[key];
    if (value instanceof Uint8Array && !Buffer.isBuffer(value)) {
      row[key] = Buffer.from(value.buffer, value.byteOffset, value.byteLength);
    }
  }
  return row;
}

class BunStatement implements SqliteStatement {
  constructor(private readonly statement: any) {}
  run(...params: any[]): SqliteRunResult { return this.statement.run(...params); }
  get(...params: any[]): any { return withBuffers(this.statement.get(...params)); }
  all(...params: any[]): any[] {
    const rows = this.statement.all(...params);
    for (const row of rows) withBuffers(row);
    return rows;
  }
}

class BunDatabase implements SqliteDatabase {
  constructor(private readonly db: any) {}
  prepare(sql: string): SqliteStatement { return new BunStatement(this.db.prepare(sql)); }
  exec(sql: string): this { this.db.exec(sql); return this; }
  pragma(source: string): any[] { return this.db.prepare(`PRAGMA ${source}`).all(); }
  transaction<F extends (...args: any[]) => any>(fn: F): F { return this.db.transaction(fn); }
  close(): void { this.db.close(); }
}

/** Opens a SQLite file with better-sqlite3 on Node and bun:sqlite on Bun. */
export function openSqlite(file: string): SqliteDatabase {
  if (sqliteDriverName === 'bun:sqlite') {
    const { Database } = require('bun:sqlite');
    // strict: bind `@name` params from bare object keys, as better-sqlite3 does.
    return new BunDatabase(new Database(file, { strict: true }));
  }
  const BetterSqlite3 = require('better-sqlite3');
  return new BetterSqlite3(file, { timeout: 5000 });
}
