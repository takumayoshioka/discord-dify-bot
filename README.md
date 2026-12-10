# Discord Bots with OpenAI, Gemini and Dify

## Reply Bot (in the `dajare` directory)

### What This Bot Can Do

#### Reply to Japanese puns

The bot evaluates messages in configured channels and replies to Japanese puns. The default backend is the Dify chatflow. An empty answer or the exact answer `NO` skips the reply.

#### Slash Commands

This bot provides slash commands for managing channel configuration.

- Set a target channel: `/set-dajare-ch ch:[channel]`
- Remove a target channel: `/remove-dajare-ch ch:[channel]`
- Show all target channels: `/show-dajare-ch`
- Remove all target channels: `/reset-dajare-ch`

## Translator between Two Channels

### What This Bot Can Do?

#### Message Translation

This bot uses OpenAI by default to translate messages between connected Japanese and English channels. The request includes the target language, original text, and matching glossary entries.

#### Slash Commands

This bot provides slash commands regarding channel connections.

- Connect two channels via `/connect ja:[channel1] en:[channel2]`
- Disconnect two channels via `/disconnect ja:[channel1] en:[channel2]`
- Show the channel corresponding to `[channel]` via `/show-target ch:[channel]`
- Show all connected channels via `/show-all`
- Reload only the translation instructions via `/update-translation-prompt` (Manage Channels by default)

#### Translation Instructions

For OpenAI and Gemini, set `TRANSLATION_PROMPT_SHEET_RANGE` in the glossary spreadsheet, for example `'翻訳指示'!A1:A`. Write instructions down column A. The bot joins the rows with newlines, including blank rows, and preserves line breaks inside each cell. Use A2:A to skip a heading or A1 for an existing single-cell prompt. Run `/update-translation-prompt` to reload it.

For direct Dajare requests, set `DAJARE_PROMPT_SHEET_RANGE` to its own range (e.g. `'ダジャレ指示'!A1:A`). Include the evaluation criteria and instruct the model to answer exactly `NO` for non-puns or supply the reply text. The bot refreshes these instructions on startup and saves them in `db/DajarePrompt.txt`. Dify apps manage their own instructions.

The bot saves the last valid instructions in `db/TranslationPrompt.txt` and continues to use them if an update fails. If a prompt update is already in progress, wait for it to finish before retrying the command. If the bot has never loaded a valid prompt, text translation starts after the first successful update. During a Sheets outage at startup, the bot also attempts to use the saved glossary CSV. The `/update-glossary` command still updates the glossary separately.

Translations that exceed Discord's message content limit are sent as a `translation.txt` attachment.

#### Translation Triggered by Emoji Reaction

This bot replies a translated message if you reacts an original message with any of the following emoji: :flag_jp:, :flag_gb:, and :flag_us:.

### How to Run Your Bot

1. Install Docker
1. Set your environment variables to `.env`
    - Set `production` to `APP_ENV`
    - Discord token
    - Discord application id
    - Discord guild id
    - Choose `openai`, `gemini` or `dify` independently with `TRANSLATION_BACKEND` (default `openai`) and `DAJARE_BACKEND` (default `dify`). Restart to apply changes.
    - OpenAI uses `OPENAI_API_KEY` and `OPENAI_MODEL`. Gemini uses `GEMINI_API_KEY` and `GEMINI_MODEL`.
    - Set `OPENAI_BASE_URL` to override `https://api.openai.com/v1` (include the API version). Set `GEMINI_BASE_URL` to override `https://generativelanguage.googleapis.com` (the SDK appends the API version). Blank values use these defaults.
    - Dify uses `DIFY_BASE_URL` and the selected app's key: `DIFY_API_KEY_TRANS` for translation or `DIFY_API_KEY_DAJARE` for pun evaluation.
    - Google Sheets settings from `.env.example`
1. Run `make prod-up`
    - If `docker ps` includes `discord-translator`, your discord bot is running
    - Run `make prod-down` if you shutdown your bot

Existing installations can rename `BASE_URL` to `DIFY_BASE_URL` in production and to `MOCK_BASE_URL` in mock mode, keeping its value. Both settings fall back to `BASE_URL` when omitted or blank. Mock mode routes all three providers through the mock server.

## Development Setup

### Requirement

- Node.js (24.22.3) 
- Optional: Docker (29.7.2)

### Develpment Build

- Set `.env.dev`
  - Set `mock` to `APP_ENV`
  - Provider API keys are optional in mock mode
  - Set `MOCK_BASE_URL` to the local mock server URL (e.g. `http://localhost:3000/v1`). The server handles OpenAI, Gemini and Dify requests.
- Run `npm run dev` or `make dev-up` to start bot
  - These command require a local mock server to be running
  - These process refer to `.env.dev`
  - Press Ctrl+C or run `make dev-down` to shutdown your bot

#### Start Mock Server

- Run `npm run mock`
  - This commands setup local server
  - This commands restarts a local mock server everytime compiled files for it are changed
    - Note that, because `npm run dev` compiles source files, `npm run mock` restarts a local server after rerun `npm run dev` 

### Production Build

- Set `.env`
- Run `npm run start` or `make prod-up` start bot
  - Start the corresponding chatflow for each bot configured to use Dify
  - Run `make prod-down` to shutdown your bot
