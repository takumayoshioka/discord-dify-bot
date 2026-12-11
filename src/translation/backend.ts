import { glossaryDB, type TranslationDirection } from "#src/db/manager"
import { selectRequest } from "#src/backend/request"
import { env } from "#src/env"
import { readTranslationPrompt } from "#src/backend/prompt"

const getAdditionalPrompt = (dir: TranslationDirection) => {
  return (() => {
    switch (dir) {
      case "ja-to-en":
        return "翻訳先言語：英語"
      case "en-to-ja":
        return "翻訳先言語：日本語"
    }
  })() + "\n翻訳するテキストは以下の通りです。\n"
}

const getAdditionalGlossaryRows = async (
  message: string, dir: TranslationDirection
) => {
  switch (dir) {
    case "ja-to-en": {
      const chars = Array.from(message)
      const prefixes: string[] = []
      const singleCharRows = await Promise.all(chars.slice(0, -1).map((char, index) => {
        const next = chars[index + 1]
        if (next !== undefined) { prefixes.push(char + next) }
        return glossaryDB.searchBySingleChar(char)
      }))

      const lastChar = chars.at(-1)
      if (lastChar !== undefined) {
        singleCharRows.push(await glossaryDB.searchBySingleChar(lastChar))
      }

      const prefixRows = prefixes.length === 0
        ? []
        : await glossaryDB.searchByTwoCharPrefixes(prefixes)

      return [...singleCharRows.flat(), ...prefixRows]
    }

    case "en-to-ja": {
      const words = message.toLowerCase().split(/['":;()!?.,-_/*&\s]+/)
      if (words.length === 0) { return [] }

      return await glossaryDB.searchByWord(words)
    }
  }
}

const getAdditionalGlossary = async (
  message: string, dir: TranslationDirection
) => {
  const selectedRows = await getAdditionalGlossaryRows(message, dir)

  if (selectedRows.length === 0) { return "" }

  return "\n\n【翻訳に使用する用語集】\n"
    + selectedRows.map(
      ({ ja, en, hiragana, katakana, ja_abb, en_abb }) => {
        const additionalJa = [hiragana, katakana, ja_abb].filter((s) => s).join(",")
        const wordJa = (additionalJa.length === 0)
          ? ja : `${ja}（${additionalJa}）`

        const wordEn = (en_abb) ? `${en} (${en_abb})` : en

        return `${wordJa}, ${wordEn}`
      }
    ).join("\n")
}

const requestTranslation = selectRequest(env.TRANSLATION_BACKEND, env.DIFY_API_KEY_TRANS, readTranslationPrompt)

const translate = async (message: string, dir: TranslationDirection) => requestTranslation(
  getAdditionalPrompt(dir) + message + await getAdditionalGlossary(message, dir)
)

const checkConnection = async () => {
  const result = await requestTranslation("「接続テスト」を英語に翻訳してください。")
  return result.status === "Success"
}

export const translationBackend = Object.freeze({ translate, checkConnection })
