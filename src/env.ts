import { z } from "zod"
import { BACKEND_NAMES } from "#src/backend/provider"

const backend = z.enum(BACKEND_NAMES)

const optionalUrl = z.string().trim().optional().transform(value => value === "" ? undefined : value)
const httpUrl = z.url({ protocol: /^https?$/ })

const envSchema = z.object({
  DISCORD_GUILD_ID: z.string().min(1),

  DISCORD_TOKEN_TRANS: z.string().min(1),
  DISCORD_APP_ID_TRANS: z.string().min(1),

  DISCORD_TOKEN_DAJARE: z.string().min(1),
  DISCORD_APP_ID_DAJARE: z.string().min(1),

  APP_ENV: z.enum(["mock", "production"]),
  TRANSLATION_BACKEND: backend.default("openai"),
  DAJARE_BACKEND: backend.default("dify"),
  BASE_URL: optionalUrl,
  MOCK_BASE_URL: optionalUrl,
  DIFY_BASE_URL: optionalUrl,
  OPENAI_BASE_URL: optionalUrl,
  GEMINI_BASE_URL: optionalUrl,
  DIFY_API_KEY_TRANS: z.string().optional(),
  DIFY_API_KEY_DAJARE: z.string().optional(),
  OPENAI_API_KEY: z.string().optional(),
  OPENAI_MODEL: z.string().optional(),
  GEMINI_API_KEY: z.string().optional(),
  GEMINI_MODEL: z.string().optional(),
  GOOGLE_CREDENTIAL: z.string().min(1),
  GLOSSARY_SHEET_ID: z.string().min(1),
  GLOSSARY_SHEET_RANGE: z.string().min(1),
  DAJARE_PROMPT_SHEET_RANGE: z.string().optional(),
  TRANSLATION_PROMPT_SHEET_RANGE: z.string().optional(),
})

export const env = envSchema.superRefine((config, ctx) => {
  const selected = [config.TRANSLATION_BACKEND, config.DAJARE_BACKEND]
  const requireValue = (key: keyof typeof config) => {
    if ((config[key]?.trim() ?? "").length === 0) {
      ctx.addIssue({ code: "custom", path: [key], message: "Required for the selected backend" })
    }
  }

  const validateUrl = (key: "MOCK_BASE_URL" | "DIFY_BASE_URL" | "OPENAI_BASE_URL" | "GEMINI_BASE_URL") => {
    const legacy = key === "MOCK_BASE_URL" || key === "DIFY_BASE_URL"
    const source = legacy && config[key] === undefined && config.BASE_URL !== undefined ? "BASE_URL" : key
    if (!httpUrl.safeParse(config[source]).success) {
      ctx.addIssue({ code: "custom", path: [source], message: "Expected an HTTP or HTTPS base URL" })
    }
  }
  if (config.APP_ENV === "mock") { validateUrl("MOCK_BASE_URL") }
  else {
    if (selected.includes("dify")) { validateUrl("DIFY_BASE_URL") }
    if (selected.includes("openai") && config.OPENAI_BASE_URL !== undefined) { validateUrl("OPENAI_BASE_URL") }
    if (selected.includes("gemini") && config.GEMINI_BASE_URL !== undefined) { validateUrl("GEMINI_BASE_URL") }
  }

  if (config.TRANSLATION_BACKEND !== "dify") { requireValue("TRANSLATION_PROMPT_SHEET_RANGE") }
  if (config.DAJARE_BACKEND !== "dify") { requireValue("DAJARE_PROMPT_SHEET_RANGE") }

  if (config.APP_ENV === "mock") { return }

  if (config.TRANSLATION_BACKEND === "dify") { requireValue("DIFY_API_KEY_TRANS") }
  if (config.DAJARE_BACKEND === "dify") { requireValue("DIFY_API_KEY_DAJARE") }

  if (selected.includes("openai")) {
    requireValue("OPENAI_API_KEY")
    requireValue("OPENAI_MODEL")
  }

  if (selected.includes("gemini")) {
    requireValue("GEMINI_API_KEY")
    requireValue("GEMINI_MODEL")
  }
}).transform(config => ({
  ...config,
  MOCK_BASE_URL: config.MOCK_BASE_URL ?? config.BASE_URL,
  DIFY_BASE_URL: config.DIFY_BASE_URL ?? config.BASE_URL,
  OPENAI_BASE_URL: (config.OPENAI_BASE_URL ?? "https://api.openai.com/v1").replace(/\/+$/, ""),
  GEMINI_BASE_URL: (config.GEMINI_BASE_URL ?? "https://generativelanguage.googleapis.com").replace(/\/+$/, ""),
})).parse(process.env)
