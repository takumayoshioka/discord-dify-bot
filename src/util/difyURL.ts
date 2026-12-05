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

export type DifyKind = "translation" | "dajare"

const requestURL = "chat-messages"

/**
 * Build the Dify chat-messages endpoint from the configured base URL.
 * @throws {TypeError} If the URL is invalid.
 */
export const getWorkflowURL = () => {
  return new URL(requestURL, `${env.BASE_URL}/`)
}

const apiKeySwitch = (kind: DifyKind) => {
  switch (kind) {
    case ("translation"):
      return env.DIFY_API_KEY_TRANS
    case ("dajare"):
      return env.DIFY_API_KEY_DAJARE
  }
}

/** Build JSON headers with a bearer token for the selected bot when configured. */
export const createRequestHeader = (kind: DifyKind) => {
  const headers = new Headers({
    "Content-Type": "application/json"
  })

  // set DIFY_API_KEY if it exists
  const key = apiKeySwitch(kind)
  if (key !== undefined) {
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
 * Send a blocking Dify chat request for the selected bot.
 * @returns The answer, `NoAnswer` for a valid empty answer, or a failure report.
 */
export const difyRequest = async (kind: DifyKind, message: string): Promise<DifyResult> => {
  const url = getWorkflowURL()
  const headers = createRequestHeader(kind)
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
