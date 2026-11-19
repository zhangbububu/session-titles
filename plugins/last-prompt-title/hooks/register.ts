import type { EngineInterface, Register } from 'claude-code'
import { APP_TITLE_WINDOW_MS, asRecord, freshRecord, remember, renamedByHand, type SessionRecord } from './record'
import { EARLIER_PROMPTS, titleFrom, titleFromReply, titleRequest } from './title'

const SIDEBAR = 'ccd_session_mgmt'
const SELF = { session_id: 'self' }
const COMMAND = 'auto-title'
const STORE_PREFIX = 'session:'
/** How many sessions the store keeps a record for; the oldest go first. */
const SESSIONS_KEPT = 1000

/**
 * This process's copy of the session's record. The store keeps it past a restart or a resume,
 * where a module variable alone would forget a rename by hand.
 */
type Memory = { record?: SessionRecord }

/** The sidebar's title for this session, or undefined where there is no sidebar to ask (a terminal session). */
async function sidebarTitle($: EngineInterface): Promise<string | undefined> {
  try {
    const { content, isError, structuredContent } = await $.mcp.call(SIDEBAR, 'get_session', SELF)
    if (isError) return undefined
    const text = content.find(block => block.type === 'text')?.text
    const info = structuredContent ?? (text === undefined ? undefined : JSON.parse(text))
    const title = (info as { title?: unknown } | undefined)?.title
    return typeof title === 'string' ? title : undefined
  } catch {
    return undefined
  }
}

async function storeKey($: EngineInterface): Promise<string> {
  return `${STORE_PREFIX}${await $.session.id()}`
}

async function load($: EngineInterface, memory: Memory): Promise<SessionRecord> {
  if (memory.record !== undefined) return memory.record
  let stored: SessionRecord | undefined
  try {
    stored = asRecord(await $.store.get(await storeKey($)))
  } catch {
    stored = undefined
  }
  memory.record = stored ?? freshRecord(await $.clock.now())
  return memory.record
}

async function save($: EngineInterface, memory: Memory, record: SessionRecord): Promise<void> {
  const isNew = memory.record === undefined || memory.record.ours.length === 0
  memory.record = record
  try {
    await $.store.set(await storeKey($), record)
    if (isNew) {
      const keys = (await $.store.keys()).filter(key => key.startsWith(STORE_PREFIX))
      for (const key of keys.slice(0, Math.max(0, keys.length - SESSIONS_KEPT))) await $.store.delete(key)
    }
  } catch {
    // Titling goes on with the copy in memory; only a restart would lose it.
  }
}

/** Locks the session when its title was given by hand; true when it is (or already was) locked. */
async function lockedByHand($: EngineInterface, memory: Memory): Promise<boolean> {
  const record = await load($, memory)
  if (record.manual) return true
  if (!renamedByHand(record, await sidebarTitle($), await $.clock.now())) return false
  await save($, memory, { ...record, manual: true })
  return true
}

/** Once the app's title window closes, takes whatever title stands as the app's own, not a rename by hand. */
async function adoptAppTitle($: EngineInterface, memory: Memory): Promise<void> {
  const record = await load($, memory)
  if (record.manual) return
  const current = await sidebarTitle($)
  if (current !== undefined && !record.ours.includes(current)) await save($, memory, remember(record, current))
}

/** Clears the lock: the title that stands now counts as the plugin's, so the next prompt retitles. */
async function unlock($: EngineInterface, memory: Memory): Promise<void> {
  const record = await load($, memory)
  const current = await sidebarTitle($)
  const ours = current === undefined ? record.ours : remember(record, current).ours
  await save($, memory, { ours, since: record.since })
}

/** Writes the model's title to the sidebar, unless the session was renamed by hand meanwhile. */
async function titleSidebar($: EngineInterface, memory: Memory, title: string): Promise<void> {
  if (await lockedByHand($, memory)) return
  await save($, memory, remember(await load($, memory), title))
  await $.mcp.call(SIDEBAR, 'set_session_title', { ...SELF, title })
}

export const register: Register = on => {
  let latest = 0
  const earlier: string[] = [] // the user's previous titled prompts, oldest first
  const memory: Memory = {}

  on('session.start', async ($, e, next) => {
    await $.command
      .register({ name: COMMAND, description: 'Let last-prompt-title retitle this session again after a rename by hand' })
      .catch(() => undefined)
    return next(e)
  })

  on('command.run', { command: COMMAND }, async $ => {
    await unlock($, memory)
    return { text: 'Auto titles are back on: your next prompt retitles this session.', isTextDisplayOnly: true }
  })

  on('classic.UserPromptSubmit', async ($, e, next) => {
    const ran = await next(e)
    if (e.source !== undefined && e.source !== 'user') return ran

    const sessionTitle = titleFrom(e.prompt)
    if (sessionTitle === undefined) return ran

    const request = ++latest
    const ask = titleRequest(e.prompt, earlier)
    earlier.push(e.prompt)
    if (earlier.length > EARLIER_PROMPTS) earlier.shift()

    try {
      if (await lockedByHand($, memory)) return ran

      const record = await load($, memory)
      const isFirst = record.ours.length === 0
      await save($, memory, remember(record, sessionTitle))

      // The desktop app titles a new session itself, a few seconds after its first prompt, and may land
      // that title after the model's. Whatever title stands once the window closes is taken as the app's.
      if (isFirst) {
        $.clock.after(APP_TITLE_WINDOW_MS, () => {
          adoptAppTitle($, memory).catch(() => undefined)
        })
      }
    } catch {
      // The lock could not be read: title the session as before rather than not at all.
    }

    // The sidebar reads ccd_session_mgmt, not the CLI custom-title record.
    // A terminal session has no such server; the CLI title still applies.
    // Not awaited: the turn starts with the cut title, the model's lands after.
    void $.model
      .complete({ model: 'haiku', effort: 'low', maxTokens: 64, timeoutMs: 15000, ...ask })
      .then(reply => {
        if (request !== latest) return // a newer prompt's title is on its way
        const title = (reply.isAnswered ? titleFromReply(reply.text) : undefined) ?? sessionTitle
        return titleSidebar($, memory, title)
      })
      .catch(() => undefined)

    return { ...ran, sessionTitle }
  })
}
