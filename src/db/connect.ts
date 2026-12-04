import {
  type Generated,
} from "kysely"
import { type DB, openDB, CoreDB, dbError } from "#src/db/common"

const CONNECT_DB_TABLE = "channel_pair_queue"

type RawConnectDB = {
  [CONNECT_DB_TABLE]: {
    id: Generated<number>,
    ja_channel_id: string,
    en_channel_id: string,
  }
}

export class ChannelConnectionFailure extends Error { };
export class ChannelDisconnectionFailure extends Error { };

type JA_TO_EN = "ja-to-en"
type EN_TO_JA = "en-to-ja"
export type TranslationDirection = JA_TO_EN | EN_TO_JA
export type TranslationTarget = {
  channelID: string
  direction: TranslationDirection
}

class ConnectDBImpl extends CoreDB<RawConnectDB> {
  /** Open the channel-pair database. Call `init` before use. */
  static open = async (path: string) => {
    return new ConnectDBImpl(await openDB(path), CONNECT_DB_TABLE)
  }

  /**
   * Create the channel-pair table if needed.
   * @throws {DBError} If table creation fails.
   */
  init = async () => {
    try {
      await this.db.schema
        .createTable(CONNECT_DB_TABLE)
        .ifNotExists()
        .addColumn("id", "integer", (col) => col.primaryKey())
        .addColumn("ja_channel_id", "text", (col) => col.notNull())
        .addColumn("en_channel_id", "text", (col) => col.notNull())
        .execute()
    } catch (err) {
      return dbError("initializing connection db", err)
    }
  }

  /**
   * Resolve the peer channel and translation direction from either channel ID.
   * @returns The translation target, or `undefined` if the channel is unpaired.
   */
  getTargetChannel = async (
    channelID: string
  ): Promise<TranslationTarget | undefined> => {
    const targetChannelIDDir =
      await this.db
        .selectFrom(CONNECT_DB_TABLE)
        .where((exp) =>
          exp.or([
            exp("ja_channel_id", "==", channelID),
            exp("en_channel_id", "==", channelID),
          ]))
        .select((exp) => {
          const isJa = exp("ja_channel_id", "==", channelID)

          return [
            exp.case()
              .when(isJa)
              .then(exp.ref("en_channel_id"))
              .else(exp.ref("ja_channel_id"))
              .end()
              .as("channelID"),
            exp.case()
              .when(isJa)
              .then("ja-to-en" as JA_TO_EN)
              .else("en-to-ja" as EN_TO_JA)
              .end()
              .as("direction"),
          ]
        })
        .executeTakeFirst()

    if (!targetChannelIDDir) { return undefined }

    return targetChannelIDDir
  }

  /**
   * Pair a Japanese channel with an English channel for bidirectional translation.
   * @throws {ChannelConnectionFailure} If the IDs match or either channel is already paired.
   */
  enqueue = async (
    ja_channel_id: string,
    en_channel_id: string,
  ) => {
    const existingPair = await this.db
      .selectFrom(CONNECT_DB_TABLE)
      .selectAll()
      .where((exp) =>
        exp.or([
          exp("ja_channel_id", "in", [ja_channel_id, en_channel_id]),
          exp("en_channel_id", "in", [ja_channel_id, en_channel_id]),
        ])
      )
      .executeTakeFirst()

    if (existingPair || ja_channel_id === en_channel_id) {
      throw new ChannelConnectionFailure
    }

    await this.db
      .insertInto(CONNECT_DB_TABLE)
      .values({ ja_channel_id, en_channel_id })
      .execute()
  }

  /**
   * Remove a channel pair by its IDs in either order.
   * @throws {ChannelDisconnectionFailure} If the deletion affects other than one row.
   */
  dequeue = async (ja_channel_id: string, en_channel_id: string) => {
    const deleteRes = await this.db
      .deleteFrom(CONNECT_DB_TABLE)
      .where((exp) =>
        exp.or([
          exp.and([
            exp("ja_channel_id", "==", ja_channel_id),
            exp("en_channel_id", "==", en_channel_id),
          ]),
          exp.and([
            exp("ja_channel_id", "==", en_channel_id),
            exp("en_channel_id", "==", ja_channel_id),
          ]),
        ]))
      .executeTakeFirst()

    if (deleteRes.numDeletedRows !== 1n) {
      throw new ChannelDisconnectionFailure
    }
  }

  /** Return one configured pair, or `undefined` if none exists. */
  getFirst = async () => {
    const pair = await this.db
      .selectFrom(CONNECT_DB_TABLE)
      .selectAll()
      .executeTakeFirst()

    if (pair === undefined) { return undefined }
    return {
      ja_channel_id: pair.ja_channel_id,
      en_channel_id: pair.en_channel_id
    }
  }

  /** List all Japanese and English channel pairs. */
  getAll = async () => {
    const table = await this.db
      .selectFrom(CONNECT_DB_TABLE)
      .selectAll()
      .execute()

    return table.map(({ id: _id, ja_channel_id, en_channel_id }) => {
      return { ja_channel_id, en_channel_id }
    })
  }
}

export const ConnectDB: DB<RawConnectDB, ConnectDBImpl> = ConnectDBImpl