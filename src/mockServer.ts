import { createServer, type ServerResponse } from "node:http"
import { buffer } from "node:stream/consumers"

import {
  createResponse,
  createOpenAIResponse,
  parseOpenAIRequest,
  createGeminiResponse,
  getRequest,
  parseRequest,
  parseGeminiRequest,
} from "#src/util/zodFormat"
import { env } from "#src/env"
import { getWorkflowURL } from "#src/util/difyURL"
import { unwrap } from "#src/util/result"
import { detachVoidPromise } from "#src/util/utilities"

const requestURL = getWorkflowURL(env.MOCK_BASE_URL)
const host = requestURL.hostname
const port = Number(requestURL.port || 80)

const GEMINI_MOCK_PATH = /^\/v1beta\/models\/[^/]+:generateContent$/

const respondToDify = (rawBody: string) => createResponse(getRequest(unwrap(parseRequest(rawBody))))

const respondToGemini = (rawBody: string) => {
  const { contents, systemInstruction } = unwrap(parseGeminiRequest(rawBody))
  const text = contents.flatMap(({ parts }) => parts.map(({ text }) => text)).join("") + "\n\n" + systemInstruction.parts.map(({ text }) => text).join("")
  return createGeminiResponse(text)
}

const respondToOpenAI = (rawBody: string) => {
  const response = unwrap(parseOpenAIRequest(rawBody))
  return createOpenAIResponse(response.input + "\n\n" + response.instructions)
}

const responseFor = (path: string | undefined) => {
  if (path === requestURL.pathname) { return respondToDify }
  if (path === "/v1/responses") { return respondToOpenAI }
  if (GEMINI_MOCK_PATH.test(path ?? "")) { return respondToGemini }
  return undefined
}

const sendJson = (response: ServerResponse, status: number, body: unknown) => {
  response.writeHead(status, { "Content-Type": "application/json; charset=utf-8" })
  response.end(JSON.stringify(body))
}

const server = createServer((request, response) => {
  const body = async () => {
    const respond = responseFor(request.url)
    if (request.method !== "POST" || respond === undefined) {
      sendJson(response, 404, { error: "Not found" })
      return
    }

    const rawBody = (await buffer(request)).toString("utf-8")

    try {
      sendJson(response, 200, respond(rawBody))
    } catch (err) {
      const error = respond === respondToGemini
        ? { code: 400, status: "INVALID_ARGUMENT", message: "Invalid Gemini request" }
        : `Invalid request: \n${String(err)}`
      sendJson(response, 400, { error })
    }
  }
  detachVoidPromise(body)()
})

server.listen(port, host, () => {
  console.log(`Mock server: http://${host}:${port}`)
})
