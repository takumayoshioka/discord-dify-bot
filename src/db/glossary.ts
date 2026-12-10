import { Kysely, type Generated, type Insertable } from "kysely"
import { join, dirname } from "node:path"
import { readFile } from "node:fs/promises"

import { type DB, CoreDB, dbError, openDB } from "#src/db/common"
import { env } from "#src/env"
import { updateSheetCSV } from "#src/util/spreadSheet"
import { parseGlossaryCSV, ZodResultError } from "#src/util/zodFormat"

export class GlossaryRemoveFailure extends Error { }

const GLOSSARY_DB_TABLE = "glossary_table"
const SINGLE_GLOSSARY_DB_TABLE = "single_glossary_table"
const ENGLISH_KEYWORDS_DB_TABLE = "english_keywords_table"

const credentialPath = env.GOOGLE_CREDENTIAL

export type CoreGlossaryRow = {
  ja: string,
  en: string,
  hiragana: string | null,
  katakana: string | null,
  ja_abb: string | null,
  en_abb: string | null
}

// original (user-defined) properties
type OriginalGlossaryDB = {
  id: Generated<number>
} & CoreGlossaryRow

const searchPrefixes = [
  "ja_prefix", "hiragana_prefix", "katakana_prefix", "ja_abb_prefix"
] as const

type GlossaryRow = OriginalGlossaryDB & {
  [K in typeof searchPrefixes[number]]: string | null
}

type EnKeywordRow = {
  id: Generated<number>,
  keyword: string
}

// DB with prefixes for search queries
type RawGlossaryDB = {
  [SINGLE_GLOSSARY_DB_TABLE]: GlossaryRow,
  [GLOSSARY_DB_TABLE]: GlossaryRow,
  [ENGLISH_KEYWORDS_DB_TABLE]: EnKeywordRow
}

// generates prefixes for search queries
function genPrefix(str: string): string
function genPrefix(str: string | null): string | null
function genPrefix(str: string | null) {
  if (str === null) { return null }
  return str.slice(0, 2)
}

const excludedWords = new Set([
  "a", "an", "the",
  "of", "in", "on", "at", "to", "for", "from",
  "with", "by", "as", "into", "onto", "upon",
  "about", "above", "below", "under", "over",
  "between", "among", "through", "during",
  "before", "after", "without", "within",
])

const initGlossaryTable = (
  db: Kysely<RawGlossaryDB>,
  table: typeof GLOSSARY_DB_TABLE | typeof SINGLE_GLOSSARY_DB_TABLE
) => {
  let initQuery = db.schema.createTable(table)
    .ifNotExists()
    .addColumn("id", "integer", (col) => col.primaryKey())
    .addColumn("ja", "text", (col) => col.notNull())
    .addColumn("en", "text", (col) => col.notNull())
    .addColumn("hiragana", "text")
    .addColumn("katakana", "text")
    .addColumn("ja_abb", "text")
    .addColumn("en_abb", "text")

  for (const key of searchPrefixes) {
    initQuery = initQuery.addColumn(key, "text")
  }

  return initQuery
}

class GlossaryDBImple extends CoreDB<RawGlossaryDB> {
  private constructor(
    db: Kysely<RawGlossaryDB>,
    private readonly glossaryCSVPath: string,
  ) {
    super(db, GLOSSARY_DB_TABLE)
  }

  /** Open the glossary database and set the CSV path to `Glossary.csv` beside it. Call `init` before use. */
  static open = async (path: string) => {
    return new GlossaryDBImple(await openDB(path), join(dirname(path), "Glossary.csv"))
  }

  /**
   * Create the glossary tables, import the CSV, and create search indexes.
   * @throws {DBError} If any setup step fails.
   */
  init = async () => {
    try {
      const singleInitQuery = initGlossaryTable(this.db, SINGLE_GLOSSARY_DB_TABLE)
      const initQuery = initGlossaryTable(this.db, GLOSSARY_DB_TABLE)

      await singleInitQuery.execute()
      await initQuery.execute()
      await this.db.schema.createTable(ENGLISH_KEYWORDS_DB_TABLE)
        .ifNotExists()
        .addColumn("id", "integer")
        .addColumn("keyword", "text", (col) => col.notNull())
        .execute()

      await this.readCSV(true)
      await this.createIndex()
    } catch (err) {
      return dbError(`initializing glossary db`, err)
    }
  }

  /**
   * Attempt to refresh the CSV from Google Sheets, then replace glossary rows and keyword mappings from the local CSV.
   * @throws {ZodResultError} If the local CSV is invalid.
   */
  readCSV = async (useSavedCSVOnFailure = false) => {
    await updateSheetCSV(this.glossaryCSVPath, credentialPath).catch((error: unknown) => {
      if (!useSavedCSVOnFailure) { throw error }

      console.warn("Could not refresh the glossary from Google Sheets. Trying the saved CSV.")
    })

    const parsedCSV = parseGlossaryCSV(await readFile(this.glossaryCSVPath))

    let csvRows
    switch (parsedCSV.status) {
      case "Success": {
        csvRows = parsedCSV.result
        break
      }

      case "Failure": {
        throw new ZodResultError("Read Glossary CSV", parsedCSV.errorReport)
      }
    }

    const { dbSingleRows, dbRows, dbEnKeyRows } = csvRows.reduce(({ dbSingleRows, dbRows, dbEnKeyRows }, row, i) => {
      const ja = row["日本語"]
      const en = row["英語"]
      const hiragana = row["読み（ひらがな）"]
      const katakana = row["読み（かたかな）"]
      const ja_abb = row["日本語（略称）"]
      const en_abb = row["英語（略称）"]
      const ja_prefix = genPrefix(ja)
      const hiragana_prefix = genPrefix(hiragana)
      const katakana_prefix = genPrefix(katakana)
      const ja_abb_prefix = genPrefix(ja_abb)

      const newRow = {
        id: i + 1,
        ja,
        en,
        hiragana,
        katakana,
        ja_abb,
        en_abb,
        ja_prefix,
        hiragana_prefix,
        katakana_prefix,
        ja_abb_prefix
      }

      const newEnKeyRows = [...en.toLowerCase().split(/\s+/), ...en_abb.toLowerCase().split(/\s+/)]
        .filter((word) => !excludedWords.has(word))
        .map((word) => { return { id: i + 1, keyword: word } })

      if (ja.length > 1) {
        return {
          dbSingleRows,
          dbRows: [...dbRows, newRow],
          dbEnKeyRows: [...dbEnKeyRows, ...newEnKeyRows]
        }
      } else {
        return {
          dbSingleRows: [...dbSingleRows, newRow],
          dbRows,
          dbEnKeyRows: [...dbEnKeyRows, ...newEnKeyRows]
        }
      }
    }, {
      dbSingleRows: [] as Insertable<GlossaryRow>[],
      dbRows: [] as Insertable<GlossaryRow>[],
      dbEnKeyRows: [] as Insertable<EnKeywordRow>[]
    })

    await this.db.transaction().execute(async trx => {
      await trx.deleteFrom(GLOSSARY_DB_TABLE).execute()
      await trx.deleteFrom(SINGLE_GLOSSARY_DB_TABLE).execute()
      await trx.deleteFrom(ENGLISH_KEYWORDS_DB_TABLE).execute()

      if (dbRows.length > 0) {
        await trx.insertInto(GLOSSARY_DB_TABLE).values(dbRows).execute()
      }

      if (dbSingleRows.length > 0) {
        await trx.insertInto(SINGLE_GLOSSARY_DB_TABLE).values(dbSingleRows).execute()
      }

      if (dbEnKeyRows.length > 0) {
        await trx.insertInto(ENGLISH_KEYWORDS_DB_TABLE).values(dbEnKeyRows).execute()
      }
    })
  }

  /** Insert an entry into the main glossary table with its Japanese search prefixes. */
  enqueue = async (
    ja: string,
    en: string,
    hiragana: string | null,
    katakana: string | null,
    ja_abb: string | null,
    en_abb: string | null
  ) => {
    const ja_prefix = genPrefix(ja)
    const hiragana_prefix = genPrefix(hiragana)
    const katakana_prefix = genPrefix(katakana)
    const ja_abb_prefix = genPrefix(ja_abb)

    const newRow = {
      ja,
      en,
      hiragana,
      katakana,
      ja_abb,
      en_abb,
      ja_prefix,
      hiragana_prefix,
      katakana_prefix,
      ja_abb_prefix
    }

    await this.db.insertInto(GLOSSARY_DB_TABLE)
      .values(newRow)
      .onConflict(conflict => conflict.column("id").doUpdateSet(newRow))
      .execute()
  }

  /**
   * Delete main glossary entries whose Japanese or English term exactly matches the key.
   * @throws {GlossaryRemoveFailure} If the deletion affects other than one row.
   */
  dequeue = async (key: string) => {
    const deleteRes = await this.db
      .deleteFrom(GLOSSARY_DB_TABLE)
      .where((exp) =>
        exp.or([
          exp("ja", "==", key),
          exp("en", "==", key)
        ]))
      .executeTakeFirst()

    if (deleteRes.numDeletedRows !== 1n) {
      throw new GlossaryRemoveFailure
    }
  }

  /** Ensure the glossary prefix and English keyword indexes exist. */
  createIndex = async () => {
    for (const col of searchPrefixes) {
      await this.db.schema
        .createIndex(`${col}_index`)
        .ifNotExists()
        .on(GLOSSARY_DB_TABLE)
        .column(col)
        .execute()

      await this.db.schema
        .createIndex(`${col}_index`)
        .ifNotExists()
        .on(SINGLE_GLOSSARY_DB_TABLE)
        .column(col)
        .execute()
    }

    await this.db.schema
      .createIndex("keyword_index")
      .ifNotExists()
      .on(ENGLISH_KEYWORDS_DB_TABLE)
      .column("keyword")
      .execute()
  }

  /**
   * Find an exact Japanese term in the single-character glossary.
   * @param char - A string of length one in JavaScript. Other lengths return no matches.
   */
  searchBySingleChar = async (char: string): Promise<CoreGlossaryRow[]> => {
    if (char.length === 0 || char.length > 1) {
      return []
    }

    return await this.db.selectFrom(SINGLE_GLOSSARY_DB_TABLE)
      .select(["ja", "hiragana", "katakana", "ja_abb", "en", "en_abb"])
      .where(exp => exp("ja", "=", char))
      .execute()
  }

  /** Find entries matching any supplied two-character prefix of a Japanese term, reading, or abbreviation. */
  searchByTwoCharPrefixes = async (prefixes: string[]): Promise<CoreGlossaryRow[]> => {
    return await this.db.selectFrom(GLOSSARY_DB_TABLE)
      .select(["ja", "hiragana", "katakana", "ja_abb", "en", "en_abb"])
      .where(exp => exp.or([
        exp("ja_prefix", "in", prefixes),
        exp("hiragana_prefix", "in", prefixes),
        exp("katakana_prefix", "in", prefixes),
        exp("ja_abb_prefix", "in", prefixes),
      ]))
      .execute()
  }

  /** Find distinct main glossary entries matching any supplied lowercase English word from a term or abbreviation. */
  searchByWord = async (words: string[]): Promise<CoreGlossaryRow[]> => {
    return await this.db.selectFrom(`${ENGLISH_KEYWORDS_DB_TABLE} as k`)
      .innerJoin(`${GLOSSARY_DB_TABLE} as g`, "g.id", "k.id")
      .select(["g.ja", "g.hiragana", "g.katakana", "g.ja_abb", "g.en", "g.en_abb"])
      .where("k.keyword", "in", words)
      .distinct()
      .execute()
  }
}

export const GlossaryDB: DB<RawGlossaryDB, GlossaryDBImple> = GlossaryDBImple
