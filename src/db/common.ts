import { mkdir } from "node:fs/promises"
import { dirname } from "node:path"
import Database from "better-sqlite3"
import {
  Kysely,
  SqliteDialect
} from "kysely"

import { InternalError } from "#src/util/utilities"

export class DBError extends InternalError {
  from: string
  /** Create a database error with operation context and an optional cause. */
  constructor(name: string, from: string, cause?: Error) {
    super(name)
    this.from = from
    this.cause = cause
  }

  /** Format the failing operation and any underlying error. */
  override toString = () => {
    const errMsg = (this.cause && this.cause instanceof Error)
      ? `:\n\`\`\n${this.cause?.toString()}\n\`\`\`` : ""
    return `DB  Error comes from ${this.from}${errMsg}`
  }
}

/**
 * Raise a database error with the failing operation and original error when available.
 * @throws {DBError} Always.
 */
export const dbError = (from: string, err: unknown): never => {
  throw new DBError(
    "DB Error",
    from,
    (err instanceof Error) ? err : undefined
  )
}

// open SQLiteDB file and returns it as DB
const openSQLiteDB = async (path: string) => {
  try {
    await mkdir(dirname(path), { recursive: true })

    const sqlite = new Database(path)

    try {
      sqlite.pragma("journal_mode = WAL")
      return sqlite
    } catch (err) {
      sqlite.close()
      throw err
    }
  } catch (err) {
    return dbError(`creating SQLite DB (path: ${path})`, err)
  }
}

/**
 * Open or create a SQLite database in WAL mode and wrap it in Kysely.
 * @throws {DBError} If SQLite setup fails.
 */
export const openDB = async <DB>(path: string) => {
  const sqlite = await openSQLiteDB(path)

  return new Kysely<DB>({
    dialect: new SqliteDialect({
      database: sqlite
    })
  })
}

export type DB<RawDB, OpenedDB extends CoreDB<RawDB>> = {
  /** Open the store at the given path. Call the returned store’s `init` before use. */
  open: (path: string) => Promise<OpenedDB>
}

export abstract class CoreDB<RawDB> {
  /** Bind the Kysely connection and the table managed by this instance. */
  constructor(
    protected readonly db: Kysely<RawDB>,
    protected readonly tableName: keyof RawDB & string
  ) { }

  /** Delete all rows from the managed table. */
  reset = async () => {
    await this.db.deleteFrom(this.tableName).execute()
  }

  /** Prepare the managed store for use. */
  abstract init: () => Promise<void>
  /** Add an entry to the managed store. */
  abstract enqueue: (...items: never[]) => Promise<unknown>
  /** Remove an entry from the managed store. */
  abstract dequeue: (...items: never[]) => Promise<unknown>
}