import {
  ContextMenuCommandBuilder,
  Events,
  type Client,
  type SlashCommandOptionsOnlyBuilder
} from "discord.js"
import { type ErrorReport } from "#src/util/result"
import { errorDB } from "#src/db/manager"
import { botErrorCommandsInteraction, commands } from "#src/util/commands"
import { detachVoidPromise, InternalError, sleep } from "#src/util/utilities"
import { difyRequest, type DifyKind } from "#src/util/difyURL"

class BotError extends InternalError {
  from: string
  constructor(name: string, from: string, cause?: Error) {
    super(name)
    this.from = from
    this.cause = cause
  }

  override toString = () => {
    const errMsg = (this.cause && this.cause instanceof Error)
      ? `:\n\`\`\n${this.cause?.toString()}\n\`\`\`` : ""
    return `Bot Error comes from ${this.from}${errMsg}`
  }
}

/**
 * Raise an internal bot error with operation context and the original error when available.
 * @throws {BotError} Always.
 */
export const botError = (from: string, err: unknown) => {
  throw new BotError(
    "Internal Bot Error",
    from,
    (err instanceof Error) ? err : undefined
  )
}

type ErrorReporter<T extends ErrorReport> =
  ((report: T) => Promise<void>) &
  ((message: string) => Promise<void>)

const DIFY_TIMEOUT = 8_000
const DIFY_RETRY_TIMEOUT = 60_000

type RetryState = "Running" | "HalfClosed" | "Closed"

const retryTimeDefault = 60 * 60 * 1_000
const retryTimeMap = new Map<RetryState, number>([
  ["Running", 5 * 60 * 1_000],
  ["HalfClosed", 15 * 60 * 1_000],
  ["Closed", 60 * 60 * 1_000],
])

const retryRequest = async (kind: DifyKind) => {
  const res = await difyRequest(kind, "接続テスト")
  return res.status !== "Failure"
}

class RetryStateMachine {
  private cooldown = false
  constructor(
    private state: RetryState,
    private getKind: () => DifyKind,
    private leave: () => Promise<void>,
    private recover: () => Promise<void>
  ) { }

  stepFailure = async () => {
    if (this.cooldown) { return }
    this.cooldown = true
    const retryTime = retryTimeMap.get(this.state) ?? retryTimeDefault
    try {
      if (this.state === "Running") {
        this.state = "HalfClosed"
        await this.leave()
      } else {
        this.state = "Closed"
      }
    } finally {
      this.scheduleRecovery(retryTime)
    }
  }

  private scheduleRecovery = detachVoidPromise(async (retryTime: number) => {
    const recovered = await this.checkRecovery(retryTime)
    if (recovered) {
      this.state = "Running"
      await this.recover()
    } else {
      await this.stepFailure()
    }
  })

  private checkRecovery = async (retryTime: number) => {
    try {
      await sleep(retryTime)
      return await retryRequest(this.getKind())
    } finally {
      this.cooldown = false
    }
  }

  get running() { return (this.state === "Running") }
}

export abstract class CoreBot<T extends ErrorReport> {
  private lastTimestamp: number
  private readonly circuitBreaker = new RetryStateMachine(
    "Running",
    () => this.kind,
    () => this.leave(),
    () => this.recover()
  )

  /** Bind a Discord client and optionally enable shared error-command handlers. */
  constructor(
    protected readonly client: Client<boolean>,
    protected readonly initFlag: boolean
  ) {
    this.lastTimestamp = Date.now()
  }

  protected abstract setEventHandlers: () => void
  protected abstract kind: DifyKind
  protected abstract leave: () => Promise<void>
  protected abstract recover: () => Promise<void>

  abstract commands:
    (SlashCommandOptionsOnlyBuilder | ContextMenuCommandBuilder)[]

  protected updateTimestamp = async (timestamp: number) => {
    const timeDiff = timestamp - this.lastTimestamp
    if (timeDiff < DIFY_TIMEOUT) {
      this.lastTimestamp += DIFY_TIMEOUT
      await sleep(DIFY_TIMEOUT - timeDiff)
    } else {
      this.lastTimestamp = timestamp + DIFY_TIMEOUT
    }
  }

  protected retryTimestamp = async () => {
    this.lastTimestamp += DIFY_RETRY_TIMEOUT
    await sleep(DIFY_TIMEOUT + DIFY_RETRY_TIMEOUT)
  }

  protected retry = async () => {
    await this.circuitBreaker.stepFailure()
  }

  /** Indicate whether the bot circuit breaker allows event processing. */
  get running() {
    return (this.circuitBreaker.running)
  }

  private coreInit = () => {
    this.client.on(Events.InteractionCreate, detachVoidPromise(botErrorCommandsInteraction))
  }

  /** Register bot event handlers and any enabled shared error-command handlers. */
  init = () => {
    if (this.initFlag) { this.coreInit() }
    this.setEventHandlers()
  }

  protected abstract errorReportToMessage: (report: T) => string

  // sends error message to specific channel 
  protected portErrorReport: ErrorReporter<T> = async (arg: T | string) => {
    const channelID = await errorDB.getFirst()
    const channel =
      this.client.channels.cache.get(channelID) ??
      await this.client.channels.fetch(channelID)

    if (!(channel?.isSendable())) { return }

    if (typeof arg === "string") {
      await channel.send(arg)
    } else {
      await channel.send(this.errorReportToMessage(arg))
    }
  }

  protected wrapper = <Args extends unknown[]>(
    f: (...args: Args) => Promise<void>
  ) => {
    return detachVoidPromise(
      async (...args: Args) => {
        if (!this.circuitBreaker.running) { return }
        try {
          await f(...args)
        } catch (err) {
          if (err instanceof InternalError) {
            await this.portErrorReport(err.toString())
          } else {
            await this.portErrorReport(
              `External Error:\n\`\`\`\n` + String(err) + `\n\`\`\``
            )
          }
        }
      }
    )
  }

  protected login = async (client: Client<true>) => {
    console.log(`Ready! Logged in as ${client.user.tag}`)
    await this.loginCallback()
  }

  protected logout = async () => {
    await this.client.destroy()
  }

  protected abstract loginCallback: () => Promise<void>
}

type CoreBotArgs = ConstructorParameters<typeof CoreBot<ErrorReport>>

const botSetupOne = <C extends CoreBot<never>>(
  BotClass: new (...args: CoreBotArgs) => C,
  client: Client<boolean>,
  head: boolean
) => {
  return new BotClass(client, head)
}

/** Build keyed bot initializers and command lists. The first list includes the shared error commands. */
export const botSetup = <
  const T extends Record<string, {
    BotClass: new (...args: CoreBotArgs) => CoreBot<never>,
    client: Client<boolean>
  }
  >>(settings: T) => {
  const res: Record<string, {
    init: () => void,
    commands: (SlashCommandOptionsOnlyBuilder | ContextMenuCommandBuilder)[]
  }> = {}
  Object.entries(settings).forEach(([key, setting], index) => {
    const head = (index === 0)
    const bot = botSetupOne(setting.BotClass, setting.client, head)
    const cmds = head ? [...bot.commands, ...commands] : bot.commands
    res[key] = { init: bot.init, commands: cmds }
  })
  return res as {
    [K in keyof T]: {
      init: () => void,
      commands: (SlashCommandOptionsOnlyBuilder | ContextMenuCommandBuilder)[]
    }
  }
}