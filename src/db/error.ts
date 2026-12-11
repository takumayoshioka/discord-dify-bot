import {
  type Generated,
} from "kysely"
import { type DB, openDB, CoreDB, dbError } from "#src/db/common"

const ERROR_CHANNEL_DB = "error_report_channel"

type RawErrorChannelDB = {
  [ERROR_CHANNEL_DB]: {
    id: Generated<number>,
    channel_id: string,
  }
}

export class ErrorSetFailure extends Error { };
export class ErrorRemoveFailure extends Error { };

class ErrorChannelDBImpl extends CoreDB<RawErrorChannelDB> {
  /** Open the error-report channel database. Call `init` before use. */
  static open = async (path: string) => {
    return new ErrorChannelDBImpl(await openDB(path), ERROR_CHANNEL_DB)
  }

  /**
   * Create the error-report channel table if needed.
   * @throws {DBError} If table creation fails.
   */
  init = async () => {
    try {
      await this.db.schema
        .createTable(ERROR_CHANNEL_DB)
        .ifNotExists()
        .addColumn("id", "integer", (col) => col.primaryKey())
        .addColumn("channel_id", "text", (col) => col.notNull())
        .execute()
    } catch (err) {
      return dbError("initializing Error DB", err)
    }
  }

  /**
   * Configure the error-report channel.
   * @throws {ErrorSetFailure} If a channel is already configured.
   */
  enqueue = async (channel_id: string) => {
    const existingID = await this.db
      .selectFrom(ERROR_CHANNEL_DB)
      .selectAll()
      .executeTakeFirst()

    if (existingID !== undefined) {
      throw new ErrorSetFailure
    }

    await this.db
      .insertInto(ERROR_CHANNEL_DB)
      .values({ channel_id })
      .execute()
  }

  /**
   * Remove the configured error-report channel by ID.
   * @throws {ErrorRemoveFailure} If the deletion affects other than one row.
   */
  dequeue = async (channel_id: string) => {
    const deleteRes = await this.db
      .deleteFrom(ERROR_CHANNEL_DB)
      .where((exp) => exp("channel_id", "==", channel_id))
      .executeTakeFirst()

    if (deleteRes.numDeletedRows !== 1n) {
      throw new ErrorRemoveFailure
    }
  }

  /** Return the configured channel ID, or undefined if none has been registered. */
  getFirst = async (): Promise<string | undefined> => {
    const row = await this.db
      .selectFrom(ERROR_CHANNEL_DB)
      .select("channel_id")
      .executeTakeFirst()
    return row?.channel_id
  }
}

export const ErrorDB: DB<RawErrorChannelDB, ErrorChannelDBImpl>
  = ErrorChannelDBImpl
