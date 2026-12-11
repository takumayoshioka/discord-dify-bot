import type { BackendName } from "#src/backend/provider"
import { difyRequest } from "#src/util/difyURL"
import { createGeminiRequest } from "#src/backend/gemini"
import { createOpenAIRequest } from "#src/backend/openai"
import { failure, type BackendResult } from "#src/backend/result"

export const selectRequest = (
  backend: BackendName, difyKey: string | undefined, readPrompt: () => Promise<string | undefined>,
): ((message: string) => Promise<BackendResult>) => {
  const withPrompt = (createRequest: typeof createOpenAIRequest) => {
    try {
      const request = createRequest()
      return async (message: string): Promise<BackendResult> => {
        const prompt = await readPrompt()
        if (prompt === undefined) { return failure("CONFIG_ERROR", "A saved prompt is required.") }
        return request(message, prompt)
      }
    } catch {
      return () => Promise.resolve(failure("CONFIG_ERROR", `Could not initialize the ${backend} client. Check its configuration.`))
    }
  }

  switch (backend) {
    case "dify": return message => difyRequest(message, difyKey)
    case "openai": return withPrompt(createOpenAIRequest)
    case "gemini": return withPrompt(createGeminiRequest)
    default: throw new Error(`Unknown backend: ${String(backend satisfies never)}`)
  }
}
