import type { ErrorReport } from "#src/util/result"
import type { BackendErrorReport } from "#src/backend/result"
import type { Message } from "discord.js"

export type MessageErrorReportBase<T extends ErrorReport> = T & {
  channelID: string,
  url: string
}

export type MessageErrorReport = MessageErrorReportBase<BackendErrorReport>

/** Add the originating Discord channel ID and message URL to an error report. */
export const withMessageContext = <T extends ErrorReport>(
  report: T,
  message: Message
): MessageErrorReportBase<T> => {
  return {
    ...report,
    channelID: message.channelId,
    url: message.url
  }
}
