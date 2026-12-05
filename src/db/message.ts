import {
  type Generated,
} from "kysely"
import { type DB, CoreDB, dbError, openDB } from "#src/db/common"

const MSG_DB_TABLE = "translation_queue"

type RawMessageDB = {
  [MSG_DB_TABLE]: {
    id: Generated<number>,
    target_channel_id: string,
    original_content: string,
    translated_content: string | null,
    attachment_json: string,
    display_name: string,
    avatar_url: string
  }
}

class MessageDBImpl extends CoreDB<RawMessageDB> {
  /** Open the translation queue database. Call `init` before use. */
  static open = async (path: string) => {
    return new MessageDBImpl(await openDB(path), MSG_DB_TABLE)
  }

  /**
   * Create the translation queue table if needed.
   * @throws {DBError} If table creation fails.
   */
  init = async () => {
    try {
      await this.db.schema
        .createTable(MSG_DB_TABLE)
        .ifNotExists()
        .addColumn("id", "integer", (col) => col.primaryKey())
        .addColumn("target_channel_id", "text", (col) => col.notNull())
        .addColumn("original_content", "text", (col) => col.notNull())
        .addColumn("translated_content", "text")
        .addColumn("attachment_json", "text", (col) => col.notNull())
        .addColumn("display_name", "text", (col) => col.notNull())
        .addColumn("avatar_url", "text")
        .execute()
    } catch (err) {
      return dbError("initializing translation db", err)
    }
  }

  /**
   * Queue an untranslated message and its delivery metadata.
   * @returns The row ID for storing the translation later, or `undefined` if no ID was returned.
   */
  enqueue = async (
    target_channel_id: string,
    original_content: string,
    attachment_json: string,
    display_name: string,
    avatar_url: string
  ) => {
    const insertedRow = await this.db
      .insertInto(MSG_DB_TABLE)
      .values({
        target_channel_id,
        original_content,
        translated_content: null,
        attachment_json,
        display_name,
        avatar_url
      })
      .returning("id")
      .executeTakeFirst()

    if (insertedRow === undefined) { return undefined }
    return insertedRow.id
  }

  /**
   * Queue a message with a translation already available.
   * @returns The row ID, or `undefined` if no ID was returned.
   */
  enqueueAll = async (
    target_channel_id: string,
    original_content: string,
    translated_content: string,
    attachment_json: string,
    display_name: string,
    avatar_url: string
  ) => {
    const insertedRow = await this.db
      .insertInto(MSG_DB_TABLE)
      .values({
        target_channel_id,
        original_content,
        translated_content,
        attachment_json,
        display_name,
        avatar_url
      })
      .returning("id")
      .executeTakeFirst()

    if (insertedRow === undefined) { return undefined }
    return insertedRow.id
  }

  /** Store the translation on an existing queue row by ID. */
  setTranslatedContent = async (
    id: number, translated_content: string
  ) => {
    await this.db
      .updateTable("translation_queue")
      .set({ translated_content })
      .where("id", "==", id)
      .execute()
  }

  /**
   * Peek at the oldest queued row for the destination channel.
   * @returns The row, which may still have a null translation, or `undefined` for an empty queue.
   */
  getTranslatedContent = async (
    target_channel_id: string
  ) => {
    return await this.db
      .selectFrom(MSG_DB_TABLE)
      .selectAll()
      .where("target_channel_id", "==", target_channel_id)
      .orderBy("id", "asc")
      .limit(1)
      .executeTakeFirst()
  }

  /** Delete a queued message by row ID after delivery. */
  dequeue = async (
    id: number
  ) => {
    await this.db
      .deleteFrom(MSG_DB_TABLE)
      .where("id", "==", id)
      .execute()
  }
}

export const MessageDB: DB<RawMessageDB, MessageDBImpl> = MessageDBImpl