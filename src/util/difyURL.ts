import { env } from "#src/env"
import {
  createRequest,
  parseErrorResponse,
  parseResponse,
  type ZodFormatErrorReport,
} from "#src/util/zodFormat"
import type { Result } from "#src/util/result"

export type DIFY_ERROR_NAME = "RETRY" | "TIMEOUT" | "HTTP_ERROR"

export type DifyResult =
  | Result<string, DifyErrorReport>
  | { status: "NoAnswer" }

export type DifyErrorReport = {
  name: DIFY_ERROR_NAME,
  message: string,
  raw: string | undefined
} | ZodFormatErrorReport

const requestURL = "chat-messages"

/**
 * Build the Dify chat-messages endpoint from the configured base URL.
 * @throws {TypeError} If the URL is invalid.
 */
export const getWorkflowURL = (baseUrl: string | undefined) => {
  return new URL(requestURL, `${baseUrl?.replace(/\/+$/, "")}/`)
}

const createRequestHeader = (apiKey: string | undefined) => {
  const headers = new Headers({
    "Content-Type": "application/json"
  })

  // set DIFY_API_KEY if it exists
  const key = apiKey?.trim()
  if (key !== undefined && key.length > 0) {
    headers.set("Authorization", `Bearer ${key}`)
  }

  return headers
}

const requestTimeout = 15_000

const fetchDifyResponse = async (url: URL, options: RequestInit) => {
  const response = await fetch(url, options)
  const rawBody = await response.text()
  return { response, rawBody }
}

/**
 * Send a blocking Dify chat request to the selected app.
 * @returns The answer, `NoAnswer` for a valid empty answer, or a failure report.
 */
export const difyRequest = async (message: string, apiKey: string | undefined): Promise<DifyResult> => {
  const url = getWorkflowURL(env.APP_ENV === "mock" ? env.MOCK_BASE_URL : env.DIFY_BASE_URL)
  const headers = createRequestHeader(apiKey)
  const requestBody = JSON.stringify(createRequest(message))
  const signal = AbortSignal.timeout(requestTimeout)
  const result = await fetchDifyResponse(url, {
    method: "POST",
    headers,
    body: requestBody,
    signal,
  }).catch(() => undefined)

  if (result === undefined) {
    return {
      status: "Failure",
      errorReport: {
        name: signal.aborted ? "TIMEOUT" : "HTTP_ERROR",
        message: signal.aborted ? `Timeout in ${requestTimeout} ms` : "Failed to read Dify response",
        raw: undefined
      }
    }
  }

  const { response, rawBody } = result
  if (!response.ok) {
    const errorResponse = parseErrorResponse(rawBody)
    switch (errorResponse.status) {
      case ("Success"): {
        const name: DIFY_ERROR_NAME =
          (errorResponse.result.status === 400) ? "RETRY" : "HTTP_ERROR"
        return {
          status: "Failure",
          errorReport: {
            name,
            message: `${errorResponse.result.status}: ${errorResponse.result.code}`,
            raw: errorResponse.result.message
          }
        }
      }

      case ("Failure"): {
        const name: DIFY_ERROR_NAME =
          (response.status === 400) ? "RETRY" : "HTTP_ERROR"
        return {
          status: "Failure",
          errorReport: {
            name,
            message: `${response.status}: ${response.statusText}`,
            raw: undefined
          }
        }
      }
    }
  }

  const body = parseResponse(rawBody)

  switch (body.status) {
    case ("Success"): {
      if (body.result.answer === "") { return { status: "NoAnswer" } }
      return {
        status: "Success",
        result: body.result.answer
      }
    }

    case ("Failure"): {
      return {
        status: "Failure",
        errorReport: body.errorReport
      }
    }
  }
}
