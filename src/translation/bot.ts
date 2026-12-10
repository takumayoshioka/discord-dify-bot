import {
  Message,
  MessageFlags,
  PermissionFlagsBits,
  TextChannel,
  Webhook,
  type Channel,
  type Interaction,
  type OmitPartialGroupDMChannel,
  type Snowflake,
  type MessageReaction,
  type PartialMessageReaction,
  type User,
  type PartialUser,
  Events,
} from "discord.js"

import { parseAttachmentFiles } from "#src/util/zodFormat"
import {
  connectDB,
  messageDB,
  type TranslationDirection,
} from "#src/db/manager"
import { CoreBot } from "#src/util/bot"
import { botConnectionCommandsInteraction, commands, type PromptUpdateCommandResult } from "#src/translation/commands"
import { withMessageContext, type MessageErrorReportBase } from "#src/util/messageError"
import { translationBackend } from "#src/translation/backend"
import type { BackendErrorReport, BackendResult } from "#src/backend/result"
import { updateTranslationPrompt } from "#src/backend/prompt"

const isTextChannel = (channel: Channel): channel is TextChannel => {
  return channel instanceof TextChannel
}

const BOT_WEBHOOK_NAME = "Webhook: Translator Bot"
const DISCORD_MESSAGE_CONTENT_LIMIT = 2_000

const translationPayload = (text: string) => text.length <= DISCORD_MESSAGE_CONTENT_LIMIT
  ? { content: text, files: [] }
  : { content: "", files: [{ attachment: Buffer.from(text, "utf-8"), name: "translation.txt" }] }

class MessageSender {
  private readonly webhooks = new Map<Snowflake, Webhook>()
  private readonly sendingChannels = new Set<Snowflake>()

  constructor(private readonly reportError: (message: string) => Promise<void>) { }

  private getWebhook = async (channel: TextChannel) => {
    const cached = this.webhooks.get(channel.id)
    if (cached !== undefined) { return cached }

    const webhooks = await channel.fetchWebhooks()
    const webhook = webhooks.find((entry) =>
      entry.owner?.id === channel.client.user.id && entry.name === BOT_WEBHOOK_NAME
    ) ?? await channel.createWebhook({ name: BOT_WEBHOOK_NAME })

    this.webhooks.set(channel.id, webhook)
    return webhook
  }

  private reportDeliveryError = async (message: string) => {
    try {
      await this.reportError(message)
    } catch {
      console.error(message)
    }
  }

  private sendTranslatedContentBody = async (targetChannel: TextChannel): Promise<void> => {
    const row = await messageDB.getTranslatedContent(targetChannel.id)
    if (row === undefined || row.translated_content === null) { return }

    const files = parseAttachmentFiles(row.attachment_json)
    if (files.status === "Failure") {
      await messageDB.dequeue(row.id)
      await this.reportDeliveryError(
        `Queued translation ${row.id} for <#${targetChannel.id}> has invalid saved attachments.`
      )
    } else {
      const webhook = await this.getWebhook(targetChannel)
      const translation = translationPayload(row.translated_content)
      const sent = await webhook.send({
        content: translation.content,
        files: [...files.result, ...translation.files],
        username: row.display_name,
        avatarURL: row.avatar_url,
      }).catch(() => undefined)

      await messageDB.dequeue(row.id)
      if (sent === undefined) {
        await this.reportDeliveryError(
          `Discord could not deliver queued translation ${row.id} to <#${targetChannel.id}>.`
        )
      }
    }

    await this.sendTranslatedContentBody(targetChannel)
  }

  sendTranslatedContent = async (targetChannel: TextChannel) => {
    if (this.sendingChannels.has(targetChannel.id)) { return }

    this.sendingChannels.add(targetChannel.id)
    try {
      await this.sendTranslatedContentBody(targetChannel)
    } finally {
      this.sendingChannels.delete(targetChannel.id)
    }
  }
}

type TranslationErrorReport = MessageErrorReportBase<BackendErrorReport>

export class TranslationBot extends CoreBot<TranslationErrorReport> {
  protected readonly backend = translationBackend

  private readonly sender = new MessageSender((message) => this.portErrorReport(message))
  private updatingPrompt = false

  private updatePrompt = async (): Promise<PromptUpdateCommandResult> => {
    if (this.updatingPrompt) { return { status: "Busy" } }

    this.updatingPrompt = true
    try {
      return await updateTranslationPrompt()
    } finally {
      this.updatingPrompt = false
    }
  }

  /** Register the ready, mirror, command, and reaction handlers. */
  setEventHandlers = () => {
    this.client.once(Events.ClientReady, this.wrapper(this.login))
    this.client.on(Events.MessageCreate, this.wrapper(this.transferMessage))
    this.client.on(Events.InteractionCreate, this.wrapper(this.replyCommand))
    this.client.on(Events.MessageReactionAdd, this.wrapper(this.replyByEmoji))
    this.client.on(Events.InteractionCreate, this.wrapper(
      (interaction: Interaction) => botConnectionCommandsInteraction(interaction, this.updatePrompt)
    ))
  }

  commands = commands

  protected errorReportToMessage = (report: TranslationErrorReport) => {
    return `${report.name}: ${report.message}\nChannel: <#${report.channelID}>\nMessage Link: ${report.url}`
  }

  // login
  protected loginCallback = async () => {
    if (!this.client.user) { return }

    // check bot permission
    const isPermission = this.client.guilds.cache.reduce(
      // this bot must have ManageWebhook permission
      (acc, guild) => {
        const botMember = guild.members.me
        if (!botMember) { return false }

        return acc
          && botMember.permissions.has(PermissionFlagsBits.ManageWebhooks)
      },
      true
    )

    if (isPermission) {
      await messageDB.reset()
    } else {
      await this.portErrorReport(`User ${this.client.user.tag} does not have ManageWebhook permission`)
      await this.logout()
    }
  }

  private notify = async (jaMsg: string, enMsg: string) => {
    const pair = await connectDB.getFirst()
    if (pair === undefined) { return }

    const jaChannel =
      this.client.channels.cache.get(pair.ja_channel_id) ??
      await this.client.channels.fetch(pair.ja_channel_id)
    const enChannel =
      this.client.channels.cache.get(pair.en_channel_id) ??
      await this.client.channels.fetch(pair.en_channel_id)

    if (!isTextChannel(jaChannel!) || !isTextChannel(enChannel!)) { return }

    await jaChannel.send(jaMsg)
    await enChannel.send(enMsg)
  }

  protected leave = async () => {
    await this.notify("ごめんなさい、仕事が立て込んでしまいました。しばらく休ませてください。", "I'll be back!")
    await messageDB.reset()
  }

  protected recover = async () => {
    await messageDB.reset()
    await this.notify("ただいま戻りました。", "I'm back!")
  }

  // translate messages sent only in TextChannel
  protected transferMessage = async (
    message: OmitPartialGroupDMChannel<Message<boolean>>
  ) => {
    // ignore messages from bot or post through webhook 
    if (message.author.bot || message.webhookId) { return }

    // get the target channel to which this bot sends a translation result
    const target = await connectDB.getTargetChannel(message.channelId)
    if (target === undefined) { return }

    const targetChannel =
      this.client.channels.cache.get(target.channelID) ??
      await this.client.channels.fetch(target.channelID)

    // reject non-TextChannel
    if (!isTextChannel(targetChannel!)) { return }

    const content = message.content
    const attachedFiles = [...message.attachments.values()]
      .map((attachment) => ({
        attachment: attachment.url,
        name: attachment.name
      }))

    // does not send empty message
    if (content.length === 0 && attachedFiles.length === 0) {
      return
    }

    // sending with copying author
    const displayName =
      message.member?.displayName ??
      message.author.displayName
    const avatarURL =
      message.member?.displayAvatarURL() ??
      message.author.displayAvatarURL()

    const rowID = await messageDB.enqueue(
      target.channelID,
      content,
      JSON.stringify(attachedFiles),
      displayName,
      avatarURL
    )

    if (!rowID) { return }

    await this.updateTimestamp(message.createdTimestamp)
    const initial: BackendResult = content.length === 0
      ? { status: "Success", result: content }
      : await this.backend.translate(content, target.direction)

    const shouldRetry = initial.status === "Failure" && initial.errorReport.name === "RETRY"
    const result = await (async () => {
      if (shouldRetry === false) { return initial }

      await this.retryTimestamp()
      return await this.backend.translate(content, target.direction)
    })()

    if (result.status === "Success") {
      await messageDB.setTranslatedContent(rowID, result.result)
      await this.sender.sendTranslatedContent(targetChannel)
      return
    }

    await messageDB.dequeue(rowID)

    if (result.status === "NoAnswer") { return }

    if (shouldRetry) { await this.retry() }

    const report = initial.status === "Failure" ? initial.errorReport : result.errorReport
    await this.portErrorReport(withMessageContext(report, message))
  }

  // translate messages if it selected by context menu
  protected replyCommand = async (
    interaction: Interaction
  ) => {
    if (!interaction.isMessageContextMenuCommand()) { return }

    const message = interaction.targetMessage
    if (message.content.length === 0) { return }

    const commandName = interaction.commandName
    const dir: TranslationDirection | undefined =
      (commandName === "ja-to-en") ? "ja-to-en"
        : (commandName === "en-to-ja") ? "en-to-ja" : undefined
    if (dir === undefined) { return }

    await interaction.deferReply({
      flags: MessageFlags.Ephemeral
    })

    await this.updateTimestamp(interaction.createdTimestamp)

    const translatedRes = await this.backend.translate(message.content, dir)
    switch (translatedRes.status) {
      case ("NoAnswer"): {
        await interaction.deleteReply()
        return
      }

      case ("Success"): {
        await interaction.editReply(translatedRes.result)
        break
      }

      case ("Failure"): {
        if (translatedRes.errorReport.name === "RETRY") {
          await this.retryTimestamp()
          const retryTranslatedRes = await this.backend.translate(message.content, dir)
          switch (retryTranslatedRes.status) {
            case ("NoAnswer"): {
              await interaction.deleteReply()
              return
            }

            case ("Success"): {
              await interaction.editReply(retryTranslatedRes.result)
              return
            }

            case ("Failure"): {
              await this.retry()
              break
            }
          }
        }
        await this.portErrorReport(
          withMessageContext(translatedRes.errorReport, message))
        await interaction.deleteReply()
        break
      }
    }
  }

  // transate messages, if it has been reacted by specific emoji
  protected replyByEmoji = async (
    reaction: MessageReaction | PartialMessageReaction,
    _user: User | PartialUser) => {
    const requestedAt = Date.now()
    if (reaction.partial) { reaction = await reaction.fetch() }

    const translationDirection =
      (reaction.emoji.name === "\u{1F1EF}\u{1F1F5}")
        ? "en-to-ja"
        : (
          reaction.emoji.name === "\u{1F1EC}\u{1F1E7}" ||
          reaction.emoji.name === "\u{1F1FA}\u{1F1F8}"
        ) ? "ja-to-en" : undefined
    if (translationDirection === undefined) { return }

    const message = reaction.message.partial
      ? await reaction.message.fetch()
      : reaction.message

    if (message.content.length === 0) { return }

    const targetChannel = message.channel
    if (!targetChannel.isSendable()) { return }

    await this.updateTimestamp(requestedAt)

    // get translation result
    const translatedRes = await this.backend.translate(message.content, translationDirection)

    switch (translatedRes.status) {
      case ("NoAnswer"): {
        return
      }

      case ("Success"): {
        await targetChannel.send({
          ...translationPayload(translatedRes.result),
          reply: {
            messageReference: message.id,
            failIfNotExists: false
          },
          allowedMentions: {
            repliedUser: false
          },
        })
        break
      }

      case ("Failure"): {
        if (translatedRes.errorReport.name === "RETRY") {
          await this.retryTimestamp()
          const retryTranslatedRes = await this.backend.translate(message.content, translationDirection)
          switch (retryTranslatedRes.status) {
            case ("NoAnswer"): {
              return
            }

            case ("Success"): {
              await targetChannel.send({
                ...translationPayload(retryTranslatedRes.result),
                reply: {
                  messageReference: message.id,
                  failIfNotExists: false
                },
                allowedMentions: {
                  repliedUser: false
                },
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
          withMessageContext(translatedRes.errorReport, message))
        break
      }
    }
  }
}
