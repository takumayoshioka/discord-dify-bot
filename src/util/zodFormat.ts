import { ResultError, type Result } from "#src/util/result"
import { parse, CsvError } from "csv-parse/sync"
import z from "zod"

export type ZOD_FORMAT_ERROR_NAME = "JSON_SYNTAX_ERROR" | "CSV_PARSE_ERROR" | "ZOD_ERROR"

export type ZodResult<T> = Result<T, ZodFormatErrorReport>

export type ZodFormatErrorReport = {
  name: ZOD_FORMAT_ERROR_NAME,
  message: string,
  raw: string
}

export class ZodResultError extends ResultError {
  override report: ZodFormatErrorReport

  /** Create an exception carrying a parser failure and its input context. */
  constructor(name: string, report: ZodFormatErrorReport) {
    super(name, report)
    this.report = report
  }

  /** Format the parser error with its raw input. */
  override toString = () => {
    return `${this.report.name}: ${this.report.message}\n\`\`\`\n${this.report.raw}\n\`\`\``
  }
}

const zodFormatHandler = (err: unknown, payload: string, raw: string)
  : ZodFormatErrorReport => {
  if (err instanceof SyntaxError) {
    return { name: "JSON_SYNTAX_ERROR", message: payload, raw }
  } else if (err instanceof CsvError) {
    return { name: "CSV_PARSE_ERROR", message: payload, raw }
  } else if (err instanceof z.ZodError) {
    return { name: "ZOD_ERROR", message: payload, raw }
  } else {
    throw err
  }
}

// required JSON format
const difyRequest = z.object({
  query: z.string(),
  inputs: z.record(z.string(), z.unknown()),
  response_mode: z.string(),
  user: z.string().min(1)
})

const difyResponse = z.object({
  answer: z.string()
})

const difyErrorResponse = z.object({
  status: z.number(),
  message: z.string(),
  code: z.string(),
})

const geminiTextParts = z.object({
  parts: z.array(z.object({ text: z.string() })).nonempty(),
})

const geminiRequest = z.object({
  contents: z.array(geminiTextParts).nonempty(),
  systemInstruction: z.object({
    parts: z.array(z.object({ text: z.string().min(1) })).nonempty(),
  }),
})

const attachmentFile = z.object({
  attachment: z.url(),
  name: z.string()
})

const jsonAttachmentFiles = z.array(attachmentFile)

const googleCredential = z.object({
  client_email: z.string().min(1),
  private_key: z.string().min(1),
})

const csvHeader = ["日本語", "英語", "読み（ひらがな）", "読み（かたかな）", "日本語（略称）", "英語（略称）"] as const

const glossary = z.record(z.enum(csvHeader), z.string()).array()

export const glossaryColumnLength = csvHeader.length

type JsonRequest = z.infer<typeof difyRequest>
type JsonResponse = z.infer<typeof difyResponse>
type CSVGlossary = z.infer<typeof glossary>

/** Build a blocking Dify chat request with the default Discord translator identity. */
export const createRequest = (message: string): JsonRequest => {
  return {
    query: message,
    inputs: {},
    response_mode: "blocking",
    user: "discord-translator"
  }
}

/** Wrap an answer in the Dify response shape used by the mock server. */
export const createResponse = (message: string): JsonResponse => {
  return {
    answer: message,
  }
}

/** Extract the query text from a validated Dify request. */
export const getRequest = (
  request: JsonRequest
) => {
  return request.query
}

/** Extract the answer text from a validated Dify response. */
export const getResponseMessage = (
  request: JsonResponse
) => {
  return request.answer
}

const jsonParserGenerator = <T>(format: z.ZodType<T>, json: string, payload: string)
  : ZodResult<T> => {
  try {
    const parsed = format.parse(JSON.parse(json))
    return {
      status: "Success",
      result: parsed
    }
  } catch (err) {
    return {
      status: "Failure",
      errorReport: zodFormatHandler(err, payload, json)
    }
  }
}

const csvParserGenerator = <
  T extends CSVGlossary
>(format: z.ZodType<T>, csv: string | Buffer<ArrayBufferLike> | Uint8Array<ArrayBufferLike>, payload: string)
  : ZodResult<T> => {
  try {
    const parsed = format.parse(parse<T>(csv, { columns: true, skip_empty_lines: true }))
    return {
      status: "Success",
      result: parsed
    }
  } catch (err) {
    return {
      status: "Failure",
      errorReport: zodFormatHandler(err, payload, csv.toString())
    }
  }
}

/** Parse Dify chat request JSON, returning a failure result for invalid input. */
export const parseRequest = (json: string) => {
  return jsonParserGenerator(difyRequest, json, "parsing Request")
}

/** Parse the text-only Gemini request supported by the mock server. */
export const parseGeminiRequest = (json: string) => {
  return jsonParserGenerator(geminiRequest, json, "parsing Gemini Request")
}

/** Wrap an answer in the Gemini response shape used by the mock server. */
export const createGeminiResponse = (text: string) => ({
  candidates: [{ content: { role: "model", parts: [{ text }] }, finishReason: "STOP" }],
})

/** Parse Dify success-response JSON, accepting empty answers and returning a failure result for invalid input. */
export const parseResponse = (json: string) => {
  return jsonParserGenerator(difyResponse, json, "parsing Dify Response")
}

/** Parse Dify HTTP error JSON, returning a failure result for invalid input. */
export const parseErrorResponse = (json: string) => {
  return jsonParserGenerator(
    difyErrorResponse,
    json,
    "parsing Dify Error Response"
  )
}

/** Parse stored Discord attachment metadata from JSON, returning a failure result for invalid input. */
export const parseAttachmentFiles = (json: string) => {
  return jsonParserGenerator(
    jsonAttachmentFiles,
    json,
    "parsing JSON of Attachment Files"
  )
}

/** Parse Google service account credential JSON, returning a failure result for invalid input. */
export const parseGoogleCredential = (json: string) => {
  return jsonParserGenerator(
    googleCredential,
    json,
    "parsing Google Credential"
  )
}

/** Parse glossary rows from CSV text or bytes, returning a failure result for invalid input. */
export const parseGlossaryCSV = (csv: string | Buffer<ArrayBufferLike> | Uint8Array<ArrayBufferLike>) => {
  return csvParserGenerator(
    glossary,
    csv,
    "parsing Glossary CSV"
  )
}

const openaiRequest = z.object({ input: z.string(), instructions: z.string(), model: z.string() })
export const parseOpenAIRequest = (json: string) => jsonParserGenerator(openaiRequest, json, "parsing OpenAI request")
export const createOpenAIResponse = (text: string) => ({
  object: "response", status: "completed",
  output: [{ type: "message", role: "assistant", content: [{ type: "output_text", text, annotations: [] }] }],
})
