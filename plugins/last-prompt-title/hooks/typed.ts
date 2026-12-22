/**
 * What a person typed, out of a prompt that may also carry text the harness or the app added. The
 * `source` of such a prompt can still say 'user', so the plugin goes by the text itself.
 */

/** Turns nobody typed: a subagent's report, another session's message, a finished task, a scheduled run. */
const MACHINE_TURN =
  /^(?:Another Claude session sent a message:\s*)?<(agent-message|cross-session-message|task-notification|scheduled-task|side-sessions-event|ci-monitor-event)(?=[\s>]|$)/

/** Blocks added around the words a person typed, and the record of a command run with `!` or `/`. */
const ADDED =
  'system-reminder|artifact-view-context|bash-input|bash-stdout|bash-stderr|' +
  'local-command-caveat|local-command-stdout|command-name|command-message|command-args'
const ADDED_BLOCK = new RegExp(`<(${ADDED})(?:\\s[^>]*)?>[\\s\\S]*?</\\1>`, 'g')
const ADDED_START = new RegExp(`^<(?:${ADDED})(?=[\\s>]|$)`)

/** The marks around pasted text. What was pasted is the user's; the marks are not. */
const PASTE_MARK = /<\/?pasted_content(?:\s[^>]*)?>/g

function withoutAdded(text: string): string {
  return text.replace(ADDED_BLOCK, '\n').replace(PASTE_MARK, '').trim()
}

/** The part of `prompt` a person typed or pasted; empty when nobody typed any of it. */
export function typedPart(prompt: string): string {
  const text = withoutAdded(prompt)
  const machine = MACHINE_TURN.exec(text)
  // A tag that never closes is someone writing about it, not a machine's turn.
  return machine !== null && text.includes(`</${machine[1]}>`) ? '' : text
}

/** `typedPart` for text the plugin stored cut short, where a block may have lost its closing tag. */
export function typedPartOfCut(text: string): string {
  const rest = withoutAdded(text)
  const isTagStub = /^<[\w-]*$/.test(rest)
  return isTagStub || MACHINE_TURN.test(rest) || ADDED_START.test(rest) ? '' : rest
}
