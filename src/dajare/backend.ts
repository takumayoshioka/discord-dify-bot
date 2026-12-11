import { selectRequest } from "#src/backend/request"
import { readDajarePrompt } from "#src/backend/prompt"
import { env } from "#src/env"

const evaluate = selectRequest(env.DAJARE_BACKEND, env.DIFY_API_KEY_DAJARE, readDajarePrompt)

const checkConnection = async () => {
  const result = await evaluate("接続テスト")
  return result.status !== "Failure"
}

export const dajareBackend = Object.freeze({ evaluate, checkConnection })
