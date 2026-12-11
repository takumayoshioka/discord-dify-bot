import type { ZOD_FORMAT_ERROR_NAME } from "#src/util/zodFormat"
import type { Result } from "#src/util/result"

export type BackendErrorReport = {
  name: "RETRY" | "TIMEOUT" | "HTTP_ERROR" | "INVALID_RESPONSE" | "CONFIG_ERROR" | ZOD_FORMAT_ERROR_NAME,
  message: string,
  raw?: string | undefined,
}

export type BackendResult = Result<string, BackendErrorReport> | { status: "NoAnswer" }

export const failure = (name: BackendErrorReport["name"], message: string): BackendResult => ({
  status: "Failure",
  errorReport: { name, message },
})

