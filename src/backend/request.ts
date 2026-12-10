import type { BackendName } from "#src/backend/provider"
import { difyRequest } from "#src/util/difyURL"
import { geminiRequest } from "#src/backend/gemini"
import { openaiRequest } from "#src/backend/openai"
import { failure, type BackendResult } from "#src/backend/result"

export const selectRequest = (
  backend: BackendName, difyKey: string | undefined, readPrompt: () => Promise<string | undefined>,
): ((message: string) => Promise<BackendResult>) => {
  const withPrompt = (request: typeof openaiRequest) => async (message: string): Promise<BackendResult> => {
    const prompt = await readPrompt()
    if (prompt === undefined) { return failure("CONFIG_ERROR", "A saved prompt is required.") }

    return request(message, prompt)
  }

  switch (backend) {
    case "dify": return message => difyRequest(message, difyKey)
    case "openai": return withPrompt(openaiRequest)
    case "gemini": return withPrompt(geminiRequest)
    default: throw new Error(`Unknown backend: ${String(backend satisfies never)}`)
  }
}
