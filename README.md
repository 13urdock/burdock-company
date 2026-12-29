# burdock-company

> Building my own world, one agent at a time.

A personal multi-agent system that runs as a single NestJS app, with Discord as its interface.
The long-term idea is a small "company" of bots (reflection, research, dev, learning, analysis),
each owning one job and sharing the same harness.

Today one bot is in daily use: a **reflection agent** that collects notes during the day and turns
them into structured daily-reflection pages in Notion. Everything else lives in the [Roadmap](#roadmap)
and is marked as planned, not shipped.

---

## What works today

| Module | What it does | Where |
|---|---|---|
| **Entries** | Stores notes (`reflection` / `trading` / `study`) in SQLite. "Today" is a logical day that starts at **5 AM**, not midnight, so a note written at 2 AM belongs to the previous day. | `src/shared/entries`, `src/core/time/day-boundary.ts` |
| **Discord `!회고` flow** | `!회고` gathers today's notes, asks an LLM to organize them into reflection items, shows a preview, and waits for **Yes / No** buttons before saving. | `src/agents/reflection`, `src/infra/discord` |
| **Notion daily save** | Approved items are written to a Notion daily-reflection database (one page per item, with category, tags and date properties). | `src/infra/notion` |
| **Agent harness** | Bots implement one `Agent` interface, declare their own triggers, and are dispatched by a registry and runner. Every run returns an `AgentResult` that is logged to `AgentRun`. | `src/core/agent`, `src/core/runlog` |
| **Channel router** | Free-text messages in the main channel are classified by intent (reflection / memo / chat / code / research) and routed to a bot, saved as a memo, answered directly, or filed as a "capability gap" card when no bot can handle them yet. | `src/core/router` |

### Blog drafting pipeline (standalone scripts)

Separate from the Discord bots, `scripts/` holds a working pipeline for a personal economics blog on Naver:

- Each post is a folder with a `post.md` (title, body with light inline markup, hashtags, image slots).
- `blog images` builds a 1080×1080 thumbnail and body images, either from Unsplash or by rendering
  an LLM-written HTML infographic to PNG with Playwright. LLM providers are tried in order with fallback.
- `blog post` drives the Naver blog editor with Playwright, applies formatting, saves each post as a
  **draft** (publishing stays manual), and reports the result to Discord.

Entry point: `bin/blog.cmd` (`images` / `post` / `all` / `login`). Design notes and selector lessons:
`docs/NAVER_BLOG_AUTOMATION.md`. The plan is to fold this into the agent harness as composable blocks
(`docs/COMPOSITION_DESIGN.md`).

### Design rules the harness enforces

- `run()` returns an `AgentResult`, never `void`, so every run is observable.
- Triggers are declared in the bot file; routing lives in the registry.
- Prompts live in separate `*.prompt.ts` files.
- LLM JSON output goes through one shared parser with retry (`src/infra/llm/json-parse.ts`).
- A failure stays inside its bot. One bot throwing never takes down the Discord client.
- New features are proven as standalone scripts in `scripts/` before they are wired into NestJS.

---

## Architecture

```
Discord topic channels (main, reflection, dev, research, alert)
   │
   ▼
DiscordGateway ──► RouterService ── intent classifier (LLM)
   │                    │
   │                    ├─ agent ─► AgentRegistry ─► AgentRunner ─► ReflectionAgent
   │                    ├─ memo  ─► EntriesService (SQLite)              │
   │                    ├─ chat  ─► direct LLM reply                     ├─► LLM (Anthropic SDK)
   │                    └─ gap   ─► CapabilityGapService (intake card)   └─► Notion (daily DB)
   │
   └─ commands (!회고) ─► AgentRegistry (same path as above)

AgentRunner ─► RunLog (AgentRun table)      AgentState ─► per-bot state between turns
```

```
src/
  core/      agent (registry, runner, flows), channel, router, runlog, state, time
  agents/    reflection/            ← one folder per bot
  infra/     discord, llm, notion, prisma
  shared/    entries/
scripts/     standalone experiments and one-off tools
docs/        design notes (Korean)
```

## Stack

- **Runtime**: Node.js, TypeScript, NestJS 11
- **Interface**: discord.js 14
- **LLM**: Anthropic SDK (`@anthropic-ai/sdk`)
- **Storage**: Prisma 7 + SQLite (better-sqlite3), Notion API (`@notionhq/client`)
- **Scheduling**: `@nestjs/schedule`
- **Browser automation**: Playwright (blog scripts)

---

## Setup

Requirements: Node.js 20+, a Discord bot token, an Anthropic API key, and a Notion integration with
access to a daily-reflection database.

```powershell
npm install
Copy-Item .env.example .env      # then fill in the values
npx prisma migrate dev           # creates the local SQLite database
npm run start:dev
```

On startup the log lists the registered agents, for example:

```
[AgentRegistry] 등록된 에이전트 1개
[AgentRegistry]   - reflection (...): !회고
```

### Quick check without Discord

The Entries module has a small REST API:

```powershell
Invoke-RestMethod -Method Post -Uri http://localhost:3000/entries `
  -ContentType 'application/json' -Body '{"content":"first note"}'
Invoke-RestMethod http://localhost:3000/entries/today
```

### Configuration

Every setting lives in one file, `src/config/settings.ts`: `.env` keys with their defaults, plus the
timeouts, limits and token budgets of each bot. `.env.example` is generated from it, and `npm run check`
fails if any other file under `src/` reads `process.env`.

```powershell
npm run settings                # effective values, missing keys, unused keys (secrets are never printed)
npm run settings -- --example   # regenerate .env.example
```

---

## Roadmap

None of the items below are implemented yet.

- **Capability gap → coding pipeline.** Today an unhandled request becomes an intake card. Next:
  the LLM writes a spec card, I approve it with a button, and a headless Claude Code run implements
  it on a branch.
- **Weekly and monthly reflections** built from the daily pages.
- **RAG search agent** over past notes, with local embeddings (`@xenova/transformers`) and a
  file-based vector index (`vectra`).
- **Event architecture** with BullMQ + Redis, so bots can react to each other instead of only to
  commands.
- **Crypto market analysis** with CCXT and `technicalindicators`. Analysis and education only:
  this project will never contain order-execution or trading code.
- **Learning bot** in a dedicated study channel that walks through how each feature was built and logs
  sessions to Notion.
- **Next.js frontend** as a live demo and dashboard, then cloud deployment.
- **Smart farm IoT**: ESP32 sensor nodes over LoRa, reporting through MQTT into the same system.

---

## Status

Personal project, developed and run on localhost. Design notes in `docs/` are written in Korean.

## License

Not licensed yet. This repo is my working space and is still evolving.
Reusable parts will be cleaned up and released as open source in separate repositories.
