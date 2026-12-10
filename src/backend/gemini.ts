import { ApiError, BlockedReason, FinishReason, GoogleGenAI } from "@google/genai"
import { env } from "#src/env"
import { failure, type BackendResult } from "#src/backend/result"

const REQUEST_TIMEOUT = 15_000
const RETRY_STATUSES: readonly number[] = [429, 500, 503]
const MOCK_API_KEY = "mock"
const MOCK_MODEL = "mock-translation"
const API_VERSION = "v1beta"

/** Request a single translation and return the completed text. */
export const geminiRequest = async (contents: string, systemInstruction: string): Promise<BackendResult> => {
  const mock = env.APP_ENV === "mock"
  const apiKey = mock ? MOCK_API_KEY : env.GEMINI_API_KEY?.trim()
  const model = mock ? MOCK_MODEL : env.GEMINI_MODEL?.trim()
  if (apiKey === undefined || apiKey.length === 0 || model === undefined || model.length === 0) {
    return failure("CONFIG_ERROR", "Configure GEMINI_API_KEY and GEMINI_MODEL before requesting a response.")
  }

  const abortSignal = AbortSignal.timeout(REQUEST_TIMEOUT)
  try {
    const gemini = new GoogleGenAI({
      enterprise: false,
      apiKey,
      apiVersion: API_VERSION,
      httpOptions: {
        baseUrl: mock ? new URL(env.MOCK_BASE_URL ?? "").origin : env.GEMINI_BASE_URL,
        retryOptions: { attempts: 1 },
      },
    })
    const response = await gemini.models.generateContent({
      model,
      contents,
      config: { systemInstruction, abortSignal },
    })

    const blockReason = response.promptFeedback?.blockReason
    if (blockReason !== undefined && blockReason !== BlockedReason.BLOCKED_REASON_UNSPECIFIED) {
      return failure("INVALID_RESPONSE", "Gemini blocked the response prompt.")
    }

    if (response.candidates?.[0]?.finishReason !== FinishReason.STOP) {
      return failure("INVALID_RESPONSE", "Gemini did not complete the response.")
    }

    const text = response.text
    if (text === undefined || text.trim().length === 0) { return { status: "NoAnswer" } }

    return { status: "Success", result: text }
  } catch (err) {
    if (abortSignal.aborted) {
      return failure("TIMEOUT", `Gemini request timed out after ${REQUEST_TIMEOUT} ms.`)
    }

    if (err instanceof ApiError) {
      const name = RETRY_STATUSES.includes(err.status) ? "RETRY" : "HTTP_ERROR"
      return failure(name, `Gemini returned HTTP ${err.status}.`)
    }

    return failure("HTTP_ERROR", "Failed to read the Gemini response.")
  }
}
