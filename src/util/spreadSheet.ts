import { readFile, rename, rm, writeFile } from "node:fs/promises"
import { randomUUIDv7 } from "node:crypto"

import { google } from "googleapis"
import { stringify } from "csv-stringify/sync"

import { env } from "#src/env"
import { glossaryColumnLength, parseGoogleCredential } from "#src/util/zodFormat"
import { type Result, type ErrorReport } from "#src/util/result"

const SHEETS_REQUEST_TIMEOUT = 30_000

/** Read a range in the configured spreadsheet using the shared read-only credential. */
export const readSheetValues = async (
  range: string, credentialPath: string,
): Promise<Result<unknown[][] | null | undefined, ErrorReport>> => {
  const parsedCredential = parseGoogleCredential(
    await readFile(credentialPath, "utf-8")
  )

  let credential
  switch (parsedCredential.status) {
    case "Success": {
      credential = parsedCredential.result
      break
    }
    case "Failure": {
      return parsedCredential
    }
  }

  const auth = new google.auth.JWT({
    email: credential.client_email,
    key: credential.private_key,
    scopes: ["https://www.googleapis.com/auth/spreadsheets.readonly"],
  })

  const sheets = google.sheets({ version: "v4", auth })
  const res = await sheets.spreadsheets.values.get({
    spreadsheetId: env.GLOSSARY_SHEET_ID,
    range,
  }, { signal: AbortSignal.timeout(SHEETS_REQUEST_TIMEOUT) })

  return { status: "Success", result: res.data.values }
}

/** Replace a local copy of sheet data after its new contents are written. */
export const writeSheetSnapshot = async (path: string, contents: string) => {
  const tmpPath = `${path}.${randomUUIDv7()}.tmp`
  try {
    await writeFile(tmpPath, contents, "utf-8")
    await rename(tmpPath, path)
  } finally {
    await rm(tmpPath, { force: true })
  }
}

/**
 * Fetch the configured Google Sheets range and replace the local glossary CSV.
 * @returns An empty-string success result or a credential validation failure.
 * @throws If file I/O or the Sheets request fails, or the range contains no rows.
 */
export const updateSheetCSV = async (glossaryCSVPath: string, credentialPath: string): Promise<Result<"", ErrorReport>> => {
  const result = await readSheetValues(env.GLOSSARY_SHEET_RANGE, credentialPath)
  if (result.status === "Failure") { return result }

  const rows = result.result
  if (!rows || rows.length === 0) {
    throw new Error()
  }

  const records = rows.map((row) =>
    Array.from({ length: glossaryColumnLength }, (_, i) => row[i] ?? ""))

  const csv = stringify(records, {
    cast: {
      string: (s) => s.trim()
    }
  })

  await writeSheetSnapshot(glossaryCSVPath, csv)

  return {
    status: "Success",
    result: ""
  }
}
