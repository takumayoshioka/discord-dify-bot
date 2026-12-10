export const BACKEND_NAMES = ["openai", "gemini", "dify"] as const
export type BackendName = typeof BACKEND_NAMES[number]
