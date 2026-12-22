import { asLog, emptyLog, logPrompt, oneLine, type PromptLog } from './prompts'

/**
 * How long after a session's first titled prompt the desktop app may still land the title it generates
 * itself. A title the plugin did not write that shows up inside this window is taken as the app's, not
 * as a rename by hand.
 */
export const APP_TITLE_WINDOW_MS = 30_000

/** How many of the titles it wrote the plugin remembers per session. */
const TITLES_KEPT = 6

/** What the plugin keeps per session. */
export type SessionRecord = {
  /** The titles the plugin wrote (or took as the app's own), oldest first. */
  ours: string[]
  /** When the plugin first titled the session, in milliseconds since the epoch. */
  since: number
  /** Set once someone renamed the session by hand: the plugin leaves its title alone from then on. */
  manual?: true
  /** The session's prompts the plugin kept; absent in a record written before 0.6.0. */
  prompts?: PromptLog
}

/** A record for a session the plugin has not titled yet. */
export function freshRecord(now: number): SessionRecord {
  return { ours: [], since: now }
}

/** `value` as a record, if it is one; anything else (an older shape, a damaged store) as undefined. */
export function asRecord(value: unknown): SessionRecord | undefined {
  if (typeof value !== 'object' || value === null) return undefined
  const { ours, since, manual, prompts } = value as Record<string, unknown>
  if (!Array.isArray(ours) || !ours.every(t => typeof t === 'string') || typeof since !== 'number') return undefined
  const log = asLog(prompts)
  return { ours, since, ...(manual === true ? { manual } : {}), ...(log === undefined ? {} : { prompts: log }) }
}

/** The record with `prompt` added as the session's latest prompt. */
export function withPrompt(record: SessionRecord, prompt: string): SessionRecord {
  return { ...record, prompts: logPrompt(record.prompts ?? emptyLog(), prompt) }
}

/** The record with its lock cleared, all else kept. */
export function unlocked(record: SessionRecord): SessionRecord {
  const { manual: _, ...rest } = record
  return rest
}

/** The record with `title` added as the newest title the plugin wrote. */
export function remember(record: SessionRecord, title: string): SessionRecord {
  if (record.ours.at(-1) === title) return record
  return { ...record, ours: [...record.ours.filter(t => t !== title), title].slice(-TITLES_KEPT) }
}

/** A title as it was written: the desktop app hands titles back with their angle brackets escaped. */
export function unescaped(title: string): string {
  return title.replaceAll('&lt;', '<').replaceAll('&gt;', '>')
}

/** Whether the plugin wrote `title`, however the app spells its brackets (it folds full-width ones too). */
export function isOurs(record: SessionRecord, title: string): boolean {
  const spelling = (t: string) => oneLine(unescaped(t).normalize('NFKC'))
  return record.ours.some(ours => spelling(ours) === spelling(title))
}

/**
 * Whether the session's `current` title was given by hand: the plugin has titled the session, the
 * title is none the plugin wrote, and the window in which the app lands its own title has passed.
 * An unknown title (no sidebar to read) never counts.
 */
export function renamedByHand(record: SessionRecord, current: string | undefined, now: number): boolean {
  if (current === undefined || record.ours.length === 0 || isOurs(record, current)) return false
  return now - record.since >= APP_TITLE_WINDOW_MS
}
