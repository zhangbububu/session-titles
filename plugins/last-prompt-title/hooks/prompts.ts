import { typedPartOfCut } from './typed'

/** How many of a session's first prompts the plugin keeps: they usually say what the session is for. */
export const FIRST_KEPT = 3

/** How many of a session's newest prompts the plugin keeps besides the first ones. */
export const RECENT_KEPT = 5

/** How many characters of each prompt the plugin keeps, on one line. */
export const PROMPT_CHARS_KEPT = 300

/**
 * The prompts of a session that the plugin keeps, each on one line and cut to PROMPT_CHARS_KEPT: the
 * first FIRST_KEPT, then the newest RECENT_KEPT. Prompts sent between the two groups are counted, not kept.
 */
export type PromptLog = {
  /** The session's first prompts, oldest first. */
  first: string[]
  /** The newest prompts after the first ones, oldest first. */
  recent: string[]
  /** How many prompts the session has had in all, the dropped ones included. */
  count: number
}

/** The prompts before the latest one: the first ones, how many were dropped after them, then the newer ones. */
export type EarlierPrompts = { first: string[]; omitted: number; recent: string[] }

/** A prompt as one line, whitespace collapsed. */
export function oneLine(text: string): string {
  return text.replace(/\s+/g, ' ').trim()
}

/** A log for a session the plugin has kept no prompt of yet. */
export function emptyLog(): PromptLog {
  return { first: [], recent: [], count: 0 }
}

/** The log with `prompt` added as the session's latest prompt. */
export function logPrompt(log: PromptLog, prompt: string): PromptLog {
  const text = oneLine(prompt).slice(0, PROMPT_CHARS_KEPT)
  if (log.first.length < FIRST_KEPT) return { first: [...log.first, text], recent: log.recent, count: log.count + 1 }
  return { first: log.first, recent: [...log.recent, text].slice(-RECENT_KEPT), count: log.count + 1 }
}

/**
 * The prompts the log holds before its latest one. The latest is the last of `recent`, or of `first`
 * while `recent` is still empty.
 */
export function earlierPrompts(log: PromptLog): EarlierPrompts {
  const omitted = Math.max(0, log.count - log.first.length - log.recent.length)
  if (log.recent.length === 0) return { first: log.first.slice(0, -1), omitted, recent: [] }
  return { first: log.first, omitted, recent: log.recent.slice(0, -1) }
}

/**
 * The log without the entries nobody typed, which versions before 0.6.1 kept. Dropping one closes the
 * ranks, so `first` stays full before `recent` holds any.
 */
function typedOnly(log: PromptLog): PromptLog {
  const kept = [...log.first, ...log.recent]
  const typed = kept.map(typedPartOfCut).filter(p => p !== '')
  if (typed.length === kept.length) return { ...log, first: typed.slice(0, log.first.length), recent: typed.slice(log.first.length) }
  return { first: typed.slice(0, FIRST_KEPT), recent: typed.slice(FIRST_KEPT), count: log.count - (kept.length - typed.length) }
}

/** `value` as a log of typed prompts, if it is a log; anything else as undefined. */
export function asLog(value: unknown): PromptLog | undefined {
  if (typeof value !== 'object' || value === null) return undefined
  const { first, recent, count } = value as Record<string, unknown>
  const isList = (list: unknown): list is string[] => Array.isArray(list) && list.every(p => typeof p === 'string')
  if (!isList(first) || !isList(recent) || typeof count !== 'number') return undefined
  return typedOnly({ first, recent, count })
}
