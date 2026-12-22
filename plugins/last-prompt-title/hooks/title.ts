import { oneLine, type EarlierPrompts } from './prompts'
import { typedPartOfCut } from './typed'

const MAX_LENGTH = 60
const MAX_PROMPT_CHARS = 1000
const MAX_EARLIER_CHARS = 300

/** What the plugin asks the model to title from. */
export type TitleMode = 'recap' | 'latest'

/** A completion that asks a model for a session title. */
export type TitleAsk = { system: string; prompt: string }

/** The `titleMode` option as a mode; anything but 'latest' is a recap, the default. */
export function titleModeOf(option: unknown): TitleMode {
  return option === 'latest' ? 'latest' : 'recap'
}

/** How many of the user's previous prompts go with the latest one, to resolve what a follow-up is about. */
export const EARLIER_PROMPTS = 3

/** One line of at most MAX_LENGTH characters from a prompt, or undefined if it holds no title. */
export function titleFrom(prompt: string): string | undefined {
  const text = oneLine(prompt)
  if (text === '' || text.startsWith('/')) return undefined
  return text.length > MAX_LENGTH ? `${text.slice(0, MAX_LENGTH - 1).trimEnd()}…` : text
}

const SYSTEM =
  'You name chat sessions from the user\'s latest <message>. Any <earlier> messages are the user\'s previous ' +
  'messages in the same session: use them only to tell what a short follow-up ("explain", "解释", "继续", "why?") ' +
  'refers to; title the latest message, not the earlier ones. ' +
  'Name the concrete subject: the function, identifier, file, feature, error or task at hand, e.g. ' +
  '"AgentManager.start 去重逻辑", "agent:start 启动流程", "Fix login redirect loop". ' +
  'Never reply with a generic label that could title any session, such as "代码解释", "代码分析", "问题咨询", ' +
  '"Code explanation", "Bug fix" or "Question". ' +
  'Reply with the title only: at most 8 words, or about 20 characters in Chinese (code identifiers may stay whole), ' +
  'in the language of the latest message, no quotes, no tags, no trailing punctuation.'

/** The completion that asks a model to title a session from the user's latest prompt and the few before it. */
export function titleRequest(prompt: string, earlier: readonly string[] = []): TitleAsk {
  const context = earlier
    .slice(-EARLIER_PROMPTS)
    .map(p => `<earlier>\n${oneLine(p).slice(0, MAX_EARLIER_CHARS)}\n</earlier>\n`)
    .join('')
  return {
    system: SYSTEM,
    prompt: `${context}<message>\n${prompt.slice(0, MAX_PROMPT_CHARS)}\n</message>`,
  }
}

const RECAP_SYSTEM =
  'You name a chat session with a recap of what the user has asked for in it. The <prompt> blocks are the user\'s ' +
  'messages in the session, oldest first, and <latest> is the newest; <omitted> stands for messages left out between ' +
  'the first ones and the newer ones. The first messages usually say what the session is for; later ones narrow it, ' +
  'take a step of it, or move on to a new subject. Write one title that keeps the session\'s overall goal in view and, ' +
  'when the work has moved on to a distinct subject, adds that subject after a single arrow, e.g. ' +
  '"插件列表 → 标题改成 prompt recap", "Login redirect loop → session cookie fix". Use at most one arrow: when the ' +
  'subject changes again, replace the part after the arrow instead of adding another. ' +
  '<current-title> is the title the session has now: keep its wording where it still fits. ' +
  'Name the concrete subjects: the functions, identifiers, files, features, errors or tasks at hand. ' +
  'Never reply with a generic label that could title any session, such as "代码解释", "代码分析", "问题咨询", ' +
  '"Code explanation", "Bug fix" or "Question". ' +
  'Reply with the title only: at most 9 words, or about 30 characters in Chinese (code identifiers may stay whole), ' +
  'in the language most of the user\'s messages are in, no quotes, no tags, no trailing punctuation.'

/**
 * The completion that asks a model to title a session with a recap of its prompts: the first ones,
 * which usually hold its goal, the newer ones and the latest, with the title it has now.
 */
export function recapRequest(prompt: string, earlier: EarlierPrompts, currentTitle?: string): TitleAsk {
  const block = (p: string) => `<prompt>\n${oneLine(p).slice(0, MAX_EARLIER_CHARS)}\n</prompt>\n`
  const title = currentTitle === undefined ? '' : `<current-title>\n${currentTitle}\n</current-title>\n`
  const gap = earlier.omitted > 0 ? `<omitted messages="${earlier.omitted}"/>\n` : ''
  return {
    system: RECAP_SYSTEM,
    prompt:
      `${title}${earlier.first.map(block).join('')}${gap}${earlier.recent.map(block).join('')}` +
      `<latest>\n${prompt.slice(0, MAX_PROMPT_CHARS)}\n</latest>`,
  }
}

const NO_EARLIER: EarlierPrompts = { first: [], omitted: 0, recent: [] }

/** The completion that titles the session in `mode` from its latest prompt and the ones the plugin kept before it. */
export function askFor(mode: TitleMode, prompt: string, earlier = NO_EARLIER, currentTitle?: string): TitleAsk {
  if (mode === 'recap') return recapRequest(prompt, earlier, currentTitle)
  return titleRequest(prompt, [...earlier.first, ...earlier.recent])
}

/** A block a reply may open with: a tag of the request it echoes, or reasoning. The end of the reply closes it too. */
const LEADING_BLOCK =
  /^<(current-title|title|prompt|latest|message|earlier|omitted|reasoning|thinking)(?:\s[^>]*)?>([\s\S]*?)(?:<\/\1>|$)/

/** The tags a model wraps its answer in; what the other blocks hold is never a title. */
const ANSWER_TAGS: readonly string[] = ['current-title', 'title']

/** The first line of `text` without wrapping quotes or trailing punctuation; a tag cut off mid-name is no title. */
function cleanLine(text: string): string | undefined {
  const line = text.trim().split('\n')[0] ?? ''
  if (/^<[\w-]*$/.test(line)) return undefined
  return titleFrom(line.replace(/^["'“‘「《\s]+|["'”’」》。.!！?？\s]+$/g, ''))
}

/**
 * A model's reply as a title, or undefined if it holds none. The title is what follows any blocks the
 * reply opens with, else what the reply wrapped in a title tag.
 */
export function titleFromReply(reply: string): string | undefined {
  let rest = reply.trim()
  let wrapped = ''
  for (let block = LEADING_BLOCK.exec(rest); block !== null; block = LEADING_BLOCK.exec(rest)) {
    if (ANSWER_TAGS.includes(block[1] ?? '')) wrapped = block[2] ?? ''
    rest = rest.slice(block[0].length).trim()
  }
  return cleanLine(rest) ?? cleanLine(wrapped)
}

/** The newest of `titles` that is one: versions before 0.6.1 also wrote bare tags and text nobody typed. */
export function newestTitle(titles: readonly string[]): string | undefined {
  for (const title of titles.toReversed()) {
    const typed = typedPartOfCut(title)
    const text = typed.startsWith('<') ? titleFromReply(typed) : typed
    if (text !== undefined && text !== '') return text
  }
  return undefined
}
