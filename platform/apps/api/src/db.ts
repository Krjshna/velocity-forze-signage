import { DatabaseSync } from 'node:sqlite'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'
import { readFileSync, mkdirSync } from 'node:fs'

const here = dirname(fileURLToPath(import.meta.url))
export const DATA_DIR = process.env.VF_DATA_DIR || join(here, '..', 'data')
export const STORAGE_DIR = process.env.VF_STORAGE_DIR || join(here, '..', 'storage')
mkdirSync(DATA_DIR, { recursive: true })
mkdirSync(join(STORAGE_DIR, 'objects'), { recursive: true })

export const db = new DatabaseSync(join(DATA_DIR, 'signage.db'))
db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;')
db.exec(readFileSync(join(here, 'schema.sql'), 'utf8'))

export function all<T = any>(sql: string, ...params: any[]): T[] {
  return db.prepare(sql).all(...params) as T[]
}
export function get<T = any>(sql: string, ...params: any[]): T | undefined {
  return db.prepare(sql).get(...params) as T | undefined
}
export function run(sql: string, ...params: any[]): { changes: number; lastInsertRowid: number | bigint } {
  return db.prepare(sql).run(...params) as any
}

let txDepth = 0
export function tx<T>(fn: () => T): T {
  if (txDepth > 0) return fn()
  db.exec('BEGIN IMMEDIATE')
  txDepth++
  try {
    const result = fn()
    db.exec('COMMIT')
    return result
  } catch (err) {
    db.exec('ROLLBACK')
    throw err
  } finally {
    txDepth--
  }
}

export function parseJson<T = any>(value: string | null | undefined, fallback: T): T {
  if (!value) return fallback
  try { return JSON.parse(value) as T } catch { return fallback }
}
