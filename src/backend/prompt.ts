import { readFile } from "node:fs/promises"
import { join } from "node:path"
import { env } from "#src/env"
import type { ErrorReport, Result } from "#src/util/result"
import { readSheetValues, writeSheetSnapshot } from "#src/util/spreadSheet"

type PromptError = ErrorReport & {
  name: "SHEET_READ_FAILED" | "INVALID_PROMPT" | "SNAPSHOT_WRITE_FAILED",
}

export type PromptResult = Result<string, PromptError>

const failure = (name: PromptError["name"], message: string): PromptResult => ({
  status: "Failure",
  errorReport: { name, message },
})

/** Load the last saved prompt from disk, preserving whitespace in valid prompts. */
const readPrompt = async (path: string): Promise<string | undefined> => {
  const prompt = await readFile(path, "utf-8").catch(() => undefined)
  return prompt !== undefined && prompt.trim().length > 0 ? prompt : undefined
}

/** Fetch and save the current instructions, returning the saved text on success. */
const updatePrompt = async (path: string, range: string | undefined): Promise<PromptResult> => {
  if (range === undefined || range.trim().length === 0) { return failure("INVALID_PROMPT", "Configure the prompt sheet range.") }

  const sheet = await readSheetValues(
    range, env.GOOGLE_CREDENTIAL,
  ).catch(() => undefined)
  if (sheet?.status !== "Success") {
    return failure("SHEET_READ_FAILED", "Could not read the prompt from Google Sheets.")
  }

  const cells = (sheet.result ?? []).map(row => row[0] ?? "")
  if (!cells.every((cell): cell is string => typeof cell === "string")) {
    return failure("INVALID_PROMPT", "Prompt rows must contain text.")
  }

  const prompt = cells.join("\n")
  if (prompt.trim().length === 0) {
    return failure("INVALID_PROMPT", "The prompt range must contain non-empty text.")
  }

  try {
    await writeSheetSnapshot(path, prompt)
  } catch {
    return failure("SNAPSHOT_WRITE_FAILED", "Could not save the prompt locally.")
  }

  return { status: "Success", result: prompt }
}

const TRANSLATION_PATH = join(process.cwd(), "db", "TranslationPrompt.txt")
const DAJARE_PATH = join(process.cwd(), "db", "DajarePrompt.txt")

export const readTranslationPrompt = () => readPrompt(TRANSLATION_PATH)
export const updateTranslationPrompt = () => updatePrompt(TRANSLATION_PATH, env.TRANSLATION_PROMPT_SHEET_RANGE)
export const readDajarePrompt = () => readPrompt(DAJARE_PATH)

const refreshPrompt = async (name: string, path: string, range: string | undefined) => {
  const result = await updatePrompt(path, range)
  if (result.status === "Failure") {
    const state = await readPrompt(path) === undefined ? "Waiting for a prompt." : "Using the last saved prompt."
    console.warn(`${name}: ${result.errorReport.message} ${state}`)
  }
}

export const initializePrompts = async (): Promise<void> => {
  if (env.TRANSLATION_BACKEND !== "dify") {
    await refreshPrompt("Translation", TRANSLATION_PATH, env.TRANSLATION_PROMPT_SHEET_RANGE)
  }
  if (env.DAJARE_BACKEND !== "dify") {
    await refreshPrompt("Dajare", DAJARE_PATH, env.DAJARE_PROMPT_SHEET_RANGE)
  }
}
