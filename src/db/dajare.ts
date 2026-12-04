import {
  type Generated,
} from "kysely"
import { type DB, openDB, CoreDB, dbError } from "#src/db/common"

const DAJARE_DB_TABLE = "dajare_table"

type RawDajareDB = {
  [DAJARE_DB_TABLE]: {
    id: Generated<number>,
    channel_id: string,
  }
}

export class NotDajareChannel extends Error { };
export class DajareSetFailure extends Error { };
export class DajareRemoveFailure extends Error { };

class DajareDBImple extends CoreDB<RawDajareDB> {
  /** Open the Dajare channel database. Call `init` before use. */
  static open = async (path: string) => {
    return new DajareDBImple(await openDB(path), DAJARE_DB_TABLE)
  }

  /**
   * Create the Dajare channel table if needed.
   * @throws {DBError} If table creation fails.
   */
  init = async () => {
    try {
      await this.db.schema
        .createTable(DAJARE_DB_TABLE)
        .ifNotExists()
        .addColumn("id", "integer", (col) => col.primaryKey())
        .addColumn("channel_id", "text", (col) => col.notNull())
        .execute()
    } catch (err) {
      return dbError("initializing Dajare DB", err)
    }
  }

  /**
   * Enable Dajare replies in the given channel.
   * @throws {DajareSetFailure} If the channel is already registered.
   */
  enqueue = async (
    channel_id: string,
  ) => {
    const existingPair = await this.db
      .selectFrom(DAJARE_DB_TABLE)
      .selectAll()
      .where((exp) => exp("channel_id", "==", channel_id))
      .executeTakeFirst()

    if (existingPair !== undefined) {
      throw new DajareSetFailure
    }

    await this.db
      .insertInto(DAJARE_DB_TABLE)
      .values({ channel_id })
      .execute()
  }

  /**
   * Disable Dajare replies in the given channel.
   * @throws {DajareRemoveFailure} If the deletion affects other than one row.
   */
  dequeue = async (channel_id: string) => {
    const deleteRes = await this.db
      .deleteFrom(DAJARE_DB_TABLE)
      .where((exp) => exp("channel_id", "==", channel_id))
      .executeTakeFirst()

    if (deleteRes.numDeletedRows !== 1n) {
      throw new DajareRemoveFailure
    }
  }

  /** Check whether a channel is registered for Dajare replies. */
  checkTarget = async (channel_id: string) => {
    const res = await this.db
      .selectFrom(DAJARE_DB_TABLE)
      .selectAll()
      .where((exp) => exp("channel_id", "==", channel_id))
      .execute()

    for (const { id: _, channel_id: channel_id_res } of res) {
      if (channel_id === channel_id_res) { return true }
    }
    return false
  }

  /** Return one registered channel ID, or `undefined` if none exists. */
  getFirst = async () => {
    const ch = await this.db
      .selectFrom(DAJARE_DB_TABLE)
      .selectAll()
      .executeTakeFirst()

    if (ch === undefined) { return undefined }
    return ch.channel_id
  }

  /** List all channels registered for Dajare replies. */
  getAll = async () => {
    const table = await this.db
      .selectFrom(DAJARE_DB_TABLE)
      .selectAll()
      .execute()

    return table.map(({ id: _id, channel_id }) => {
      return { channel_id }
    })
  }
}

export const DajareDB: DB<RawDajareDB, DajareDBImple> = DajareDBImple