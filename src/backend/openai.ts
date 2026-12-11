import OpenAI from "openai"
import { env } from "#src/env"
import { failure, type BackendResult } from "#src/backend/result"

const REQUEST_TIMEOUT = 15_000

export const createOpenAIRequest = () => {
  const mock = env.APP_ENV === "mock"
  const model = mock ? "mock-model" : env.OPENAI_MODEL?.trim()
  if (model === undefined) { throw new Error("Configure OPENAI_MODEL.") }
  const client = new OpenAI({
    apiKey: mock ? "mock" : env.OPENAI_API_KEY?.trim(),
    baseURL: mock ? new URL("/v1", env.MOCK_BASE_URL).href : env.OPENAI_BASE_URL,
    maxRetries: 0,
    timeout: REQUEST_TIMEOUT,
  })

  return async (input: string, instructions: string): Promise<BackendResult> => {
    try {
      const response = await client.responses.create({ model, instructions, input, store: false })
      if (response.status !== "completed") {
        return failure("INVALID_RESPONSE", "OpenAI did not complete the response.")
      }

      const text = response.output_text
      if (text.trim().length === 0) { return { status: "NoAnswer" } }

      return { status: "Success", result: text }
    } catch (err) {
      if (err instanceof OpenAI.APIConnectionTimeoutError) {
        return failure("TIMEOUT", `OpenAI request timed out after ${REQUEST_TIMEOUT} ms.`)
      }

      if (err instanceof OpenAI.APIError && err.status !== undefined) {
        const retry = err.status === 429 || err.status >= 500
        return failure(retry ? "RETRY" : "HTTP_ERROR", `OpenAI returned HTTP ${err.status}.`)
      }

      return failure("HTTP_ERROR", "Failed to read the OpenAI response.")
    }
  }
}
