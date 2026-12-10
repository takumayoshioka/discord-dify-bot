import { env } from "#src/env"
import {
  ApplicationCommandType,
  SlashCommandBuilder,
  ContextMenuCommandBuilder,
  ChannelType,
  type Interaction,
  ChatInputCommandInteraction,
  PermissionFlagsBits,
} from "discord.js"

import {
  connectDB,
  messageDB,
  ChannelConnectionFailure,
  ChannelDisconnectionFailure,
  glossaryDB
} from "#src/db/manager"
import { botError } from "#src/util/bot"
import { readTranslationPrompt, type PromptResult } from "#src/backend/prompt"

const CONNECT_COMMAND_NAME = "connect"
const DISCONNECT_COMMAND_NAME = "disconnect"
const SHOW_TARGET_COMMAND_NAME = "show-target"
const SHOW_ALL_COMMAND_NAME = "show-all"
const RESET_CHANNEL_DB_COMMAND_NAME = "reset-ch"
const RESET_MESSAGE_DB_COMMAND_NAME = "reset-msg"
const UPDATE_GLOSSARY_COMMAND_NAME = "update-glossary"
const UPDATE_TRANSLATION_PROMPT_COMMAND_NAME = "update-translation-prompt"

const CONNECT_DISCONNECT_OPTION = { ja: "ja", en: "en" }
const SHOW_TARGET_OPTION = "ch"

// connect/disconnect command builder
const connectCommand = new SlashCommandBuilder()
  .setName(CONNECT_COMMAND_NAME)
  .setDescription("Connect ja/en channels")
  .setDefaultMemberPermissions(PermissionFlagsBits.ManageChannels)
  .addChannelOption((option) =>
    option
      .setName(CONNECT_DISCONNECT_OPTION.ja)
      .setDescription("Japanese channel")
      .setRequired(true)
      .addChannelTypes(ChannelType.GuildText)
  )
  .addChannelOption((option) =>
    option
      .setName(CONNECT_DISCONNECT_OPTION.en)
      .setDescription("English channel")
      .setRequired(true)
      .addChannelTypes(ChannelType.GuildText)
  )

const disconnectCommand = new SlashCommandBuilder()
  .setName(DISCONNECT_COMMAND_NAME)
  .setDescription("Disconnect ja/en channels")
  .setDefaultMemberPermissions(PermissionFlagsBits.ManageChannels)
  .addChannelOption((option) =>
    option
      .setName(CONNECT_DISCONNECT_OPTION.ja)
      .setDescription("Japanese channel")
      .setRequired(true)
      .addChannelTypes(ChannelType.GuildText)
  )
  .addChannelOption((option) =>
    option
      .setName(CONNECT_DISCONNECT_OPTION.en)
      .setDescription("English channel")
      .setRequired(true)
      .addChannelTypes(ChannelType.GuildText)
  )

const showTargetCommand = new SlashCommandBuilder()
  .setName(SHOW_TARGET_COMMAND_NAME)
  .setDescription("Show connected target channel")
  .addChannelOption((option) =>
    option
      .setName(SHOW_TARGET_OPTION)
      .setDescription("Target channel")
      .setRequired(true)
      .addChannelTypes(ChannelType.GuildText)
  )

const showAllCommand = new SlashCommandBuilder()
  .setName(SHOW_ALL_COMMAND_NAME)
  .setDescription("Show all connected channels")

const resetChDBCommand = new SlashCommandBuilder()
  .setName(RESET_CHANNEL_DB_COMMAND_NAME)
  .setDescription("Reset channel DB")
  .setDefaultMemberPermissions(PermissionFlagsBits.ManageChannels)

const resetMsgDBCommand = new SlashCommandBuilder()
  .setName(RESET_MESSAGE_DB_COMMAND_NAME)
  .setDescription("Reset message DB")

// build a translate command in context menu
const translateMessageCommand = new ContextMenuCommandBuilder()
  .setName("translate")
  .setType(ApplicationCommandType.Message)

const updateGlossaryCommand = new SlashCommandBuilder()
  .setName(UPDATE_GLOSSARY_COMMAND_NAME)
  .setDescription("Update glossary")
  .setDefaultMemberPermissions(PermissionFlagsBits.ManageChannels)

const updateTranslationPromptCommand = new SlashCommandBuilder()
  .setName(UPDATE_TRANSLATION_PROMPT_COMMAND_NAME)
  .setDescription("Reload the translation prompt from Google Sheets")
  .setDefaultMemberPermissions(PermissionFlagsBits.ManageChannels)

export const commands = [
  translateMessageCommand,
  connectCommand,
  disconnectCommand,
  showTargetCommand,
  showAllCommand,
  resetChDBCommand,
  resetMsgDBCommand,
  updateGlossaryCommand,
  ...(env.TRANSLATION_BACKEND === "dify" ? [] : [updateTranslationPromptCommand]),
]

const interactionConnect = async (
  interaction: ChatInputCommandInteraction
) => {
  const jaChannel = interaction.options.getChannel(
    CONNECT_DISCONNECT_OPTION.ja
  )
  const enChannel = interaction.options.getChannel(
    CONNECT_DISCONNECT_OPTION.en
  )
  if (!jaChannel || !enChannel) {
    return
  }
  await interaction.deferReply()
  try {
    await connectDB.enqueue(jaChannel.id, enChannel.id)
    await interaction.editReply("Connected.")
  } catch (err) {
    if (err instanceof ChannelConnectionFailure) {
      await interaction.editReply("Connection failure.")
    } else {
      await interaction.editReply("Failure.")
      return botError("connect command", err)
    }
  }
}

const interactionDisconnect = async (
  interaction: ChatInputCommandInteraction
) => {
  const jaChannel = interaction.options.getChannel(
    CONNECT_DISCONNECT_OPTION.ja
  )
  const enChannel = interaction.options.getChannel(
    CONNECT_DISCONNECT_OPTION.en
  )
  if (!jaChannel || !enChannel) {
    return
  }
  await interaction.deferReply()
  try {
    await connectDB.dequeue(jaChannel.id, enChannel.id)
    await interaction.editReply("Disconnected.")
  } catch (err) {
    if (err instanceof ChannelDisconnectionFailure) {
      await interaction.editReply("Disconnection failure.")
    } else {
      await interaction.editReply("Failure.")
      return botError("disconnect command", err)
    }
  }
}

const interactionShowTarget = async (
  interaction: ChatInputCommandInteraction
) => {
  const srcChannel = interaction.options.getChannel(SHOW_TARGET_OPTION)
  if (!srcChannel) { return }
  await interaction.deferReply()
  try {
    const dstChannel = await connectDB.getTargetChannel(srcChannel.id)
    if (dstChannel === undefined) {
      await interaction.editReply(
        `Channel <#${srcChannel.id}> is not connected.`
      )
      return
    }

    await interaction.editReply(`Target channel is <#${dstChannel.channelID}>`)
  } catch (err) {
    await interaction.editReply("Failure.")
    return botError("show-target command", err)
  }
}

const interactionShowAll = async (
  interaction: ChatInputCommandInteraction
) => {
  await interaction.deferReply()
  const channelPairs = await connectDB.getAll()
  const channelPairTexts: string[] = []
  for (const { ja_channel_id, en_channel_id } of channelPairs) {
    channelPairTexts.push(
      `ja: <#${ja_channel_id}> :left_right_arrow: en: <#${en_channel_id}>`
    )
  }
  const replyText = (channelPairTexts.length === 0)
    ? "No connected channels"
    : channelPairTexts.join("\n")
  await interaction.editReply(replyText)
}

const interactionResetChDB = async (
  interaction: ChatInputCommandInteraction
) => {
  await interaction.deferReply()
  try {
    await connectDB.reset()
    await interaction.editReply("Channel DB cleared")
  } catch (err) {
    await interaction.editReply("Failure.")
    return botError("reset-ch command", err)
  }
}

const interactionResetMsgDB = async (
  interaction: ChatInputCommandInteraction
) => {
  await interaction.deferReply()
  try {
    await messageDB.reset()
    await interaction.editReply("Message DB cleared")
  } catch (err) {
    await interaction.editReply("Failure.")
    return botError("reset-msg command", err)
  }
}

const interactionUpdateGlossary = async (
  interaction: ChatInputCommandInteraction
) => {
  await interaction.deferReply()
  try {
    await glossaryDB.readCSV()
    await interaction.editReply("Glossary updated.")
  } catch (err) {
    await interaction.editReply("Failure.")
    return botError("update-glossary command", err)
  }
}

export type PromptUpdateCommandResult = PromptResult | { status: "Busy" }

/** Dispatch translation channel management slash commands. */
export const botConnectionCommandsInteraction = async (
  interaction: Interaction,
  updatePrompt: () => Promise<PromptUpdateCommandResult>,
) => {
  if (!interaction.isChatInputCommand()) { return }

  switch (interaction.commandName) {
    case CONNECT_COMMAND_NAME: {
      await interactionConnect(interaction)
      break
    }

    case DISCONNECT_COMMAND_NAME: {
      await interactionDisconnect(interaction)
      break
    }

    case SHOW_TARGET_COMMAND_NAME: {
      await interactionShowTarget(interaction)
      break
    }

    case SHOW_ALL_COMMAND_NAME: {
      await interactionShowAll(interaction)
      break
    }

    case RESET_CHANNEL_DB_COMMAND_NAME: {
      await interactionResetChDB(interaction)
      break
    }

    case RESET_MESSAGE_DB_COMMAND_NAME: {
      await interactionResetMsgDB(interaction)
      break
    }

    case UPDATE_GLOSSARY_COMMAND_NAME: {
      await interactionUpdateGlossary(interaction)
      break
    }

    case UPDATE_TRANSLATION_PROMPT_COMMAND_NAME: {
      await interaction.deferReply()
      const update = await updatePrompt()

      if (update.status === "Busy") {
        await interaction.editReply("Translation prompt update is already in progress.")
        break
      }
      if (update.status === "Failure") {
        const state = (await readTranslationPrompt()) === undefined
          ? "Translation is waiting for a valid prompt."
          : "Still using the previous translation prompt."
        await interaction.editReply(`${update.errorReport.message} ${state}`)
        break
      }
      await interaction.editReply("Translation prompt updated.")
      break
    }

    default: {
      return
    }
  }
}
