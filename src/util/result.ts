import { InternalError } from "#src/util/utilities"

const UNWRAP_ERROR = "Unwrapping Failure"

export class ResultError extends InternalError {
  report: ErrorReport

  /** Create an exception carrying a structured failure report. */
  constructor(name: string, report: ErrorReport) {
    super(name)
    this.report = report
  }

  /** Format the failure report as its name and message. */
  override toString = () => {
    return `${this.report.name}: ${this.report.message}`
  }
}

export type ErrorReport = {
  name: string,
  message: string
}

export type Result<T, S extends ErrorReport> = {
  status: "Success",
  result: T
} | {
  status: "Failure",
  errorReport: S
}

/**
 * Raise the default unwrap exception for a failure report.
 * @throws {ResultError} Always.
 */
export const throwDefaultResultError = <S extends ErrorReport>(errReport: S) => {
  throw new ResultError(UNWRAP_ERROR, errReport)
}

/**
 * Extract the value when the caller expects a successful result.
 * @throws {ResultError} If the result represents a failure.
 */
export const unwrap = <T, S extends ErrorReport>(err: Result<T, S>) => {
  switch (err.status) {
    case ("Success"): {
      return err.result
    }

    case ("Failure"): {
      throw new ResultError(UNWRAP_ERROR, err.errorReport)
    }
  }
}