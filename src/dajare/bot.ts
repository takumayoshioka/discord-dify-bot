import {
  Message,
  TextChannel,
  Events,
  type Channel,
  type OmitPartialGroupDMChannel,
} from "discord.js"

import { dajareBackend } from "#src/dajare/backend"
import {
  dajareDB
} from "#src/db/manager"
import { CoreBot } from "#src/util/bot"
import { botDajareCommandsInteraction, commands } from "#src/dajare/commands"
import { type MessageErrorReport, withMessageContext } from "#src/util/messageError"

const NOT_DAJARE = "NO"

const isTextChannel = (channel: Channel): channel is TextChannel => {
  return channel instanceof TextChannel
}

export class DajareBot extends CoreBot<MessageErrorReport> {
  protected readonly backend = dajareBackend

  /** Register the ready, Dajare reply, and Dajare command handlers. */
  setEventHandlers = () => {
    this.client.once(Events.ClientReady, this.wrapper(this.login))
    this.client.on(Events.MessageCreate, this.wrapper(this.dajareBotReply))
    this.client.on(Events.InteractionCreate, this.wrapper(botDajareCommandsInteraction))
  }

  commands = commands

  /** Format a backend failure with its Discord channel and message link. */
  errorReportToMessage = (report: MessageErrorReport) => {
    const raw = (report.raw === undefined)
      ? "" : `\n\`\`\`\n${report.raw}\n\`\`\``
    return `${report.name}: ${report.message}\nChannel: <#${report.channelID}>\nMessage Link: ${report.url}${raw}`
  }

  /** Provide the ready hook, which requires no additional setup for this bot. */
  loginCallback = async () => { }

  private notify = async (msg: string) => {
    const channelID = await dajareDB.getFirst()
    if (channelID === undefined) { return }

    const ch =
      this.client.channels.cache.get(channelID) ??
      await this.client.channels.fetch(channelID)

    if (!isTextChannel(ch!)) { return }

    await ch.send(msg)
  }

  protected leave = async () => {
    await this.notify("ごめんなさい、仕事が立て込んでしまいました。しばらく休ませてください。")
  }

  protected recover = async () => {
    await this.notify("ただいま戻りました。")
  }

  /** Evaluate eligible messages in registered text channels and reply when the backend identifies a pun. */
  dajareBotReply = async (
    message: OmitPartialGroupDMChannel<Message<boolean>>
  ) => {
    // ignore messages from bot or post through webhook 
    if (message.author.bot || message.webhookId) { return }

    // get the target channel to which this bot sends a translation result
    const target = await dajareDB.checkTarget(message.channelId)
    if (!target) { return }
    const targetChannel = message.channel

    // reject non-TextChannel
    if (!isTextChannel(targetChannel)) { return }

    const content = message.content

    // does not send empty request
    if (content.length === 0) { return }

    await this.updateTimestamp(message.createdTimestamp)

    // get evaluation result
    const evaluateRes = await this.backend.evaluate(content)

    switch (evaluateRes.status) {
      case ("NoAnswer"): {
        return
      }

      case ("Success"): {
        const res = evaluateRes.result
        if (res === NOT_DAJARE) { return }

        await message.reply({
          content: res,
          allowedMentions: { repliedUser: false }
        })

        break
      }

      case ("Failure"): {
        if (evaluateRes.errorReport.name === "RETRY") {
          await this.retryTimestamp()
          const retryEvaluateRes = await this.backend.evaluate(content)
          switch (retryEvaluateRes.status) {
            case ("NoAnswer"): {
              return
            }

            case ("Success"): {
              const res = retryEvaluateRes.result
              if (res === NOT_DAJARE) { return }

              await message.reply({
                content: res,
                allowedMentions: { repliedUser: false }
              })
              return
            }

            case ("Failure"): {
              await this.retry()
              break
            }
          }
        }
        await this.portErrorReport(
          withMessageContext(evaluateRes.errorReport, message))
        break
      }
    }
  }
}
