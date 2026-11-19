import type { On } from 'claude-code'
import { describe, expect, mock, test } from 'claude-code/testing'
import { APP_TITLE_WINDOW_MS, asRecord, remember, renamedByHand } from './record'
import { titleFrom, titleFromReply, titleRequest } from './title'

describe('titleFrom', () => {
  test('collapses whitespace into one line', () => {
    expect(titleFrom('  fix\n the   bug ')).toBe('fix the bug')
  })

  test('cuts long prompts with an ellipsis', () => {
    const title = titleFrom('a'.repeat(200))
    expect(title?.length).toBe(60)
    expect(title?.endsWith('…')).toBe(true)
  })

  test('skips empty prompts and slash commands', () => {
    expect(titleFrom('   ')).toBeUndefined()
    expect(titleFrom('/plugin install x')).toBeUndefined()
  })
})

describe('titleRequest / titleFromReply', () => {
  test('wraps the prompt, cut to 1000 characters', () => {
    expect(titleRequest('fix it').prompt).toBe('<message>\nfix it\n</message>')
    expect(titleRequest('a'.repeat(2000)).prompt.length).toBe('<message>\n\n</message>'.length + 1000)
  })

  test('puts up to three earlier prompts, one line each, ahead of the latest', () => {
    const { prompt } = titleRequest('解释', ['zero', 'one\n  two', 'three', 'four'])
    expect(prompt).toBe(
      '<earlier>\none two\n</earlier>\n<earlier>\nthree\n</earlier>\n<earlier>\nfour\n</earlier>\n<message>\n解释\n</message>',
    )
  })

  test('asks for a concrete subject, not a generic label', () => {
    const { system } = titleRequest('fix it')
    expect(system).toContain('concrete subject')
    expect(system).toContain('代码解释')
  })

  test('cleans quotes, punctuation and extra lines off a reply', () => {
    expect(titleFromReply('「修复登录 bug」。\nextra')).toBe('修复登录 bug')
    expect(titleFromReply('"Add dark mode."')).toBe('Add dark mode')
    expect(titleFromReply('   ')).toBeUndefined()
  })
})

type Rename = { server: string; tool: string; args: Record<string, unknown> }

describe('classic.UserPromptSubmit', () => {
  test('cuts the CLI title and asks the model for the sidebar title from the latest prompt', async ($, on) => {
    const clock = mock.clock(on)
    const asked: string[] = []
    const renames: Rename[] = []
    on('classic.UserPromptSubmit', () => ({}))
    on('model.complete', async (_$, e) => {
      asked.push(e.prompt)
      return { value: { isAnswered: true, text: `Title ${asked.length}`, usage: { input_tokens: 1, output_tokens: 1, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 } } }
    })
    on('mcp.call', async (_$, e) => {
      renames.push({ server: e.server, tool: e.tool, args: e.args })
      return { value: { content: [], isError: false } }
    })

    let result = await $.classic.UserPromptSubmit({ prompt: 'add a  dark mode\ntoggle', source: 'user' })
    for (const prompt of ['two', 'three', 'four']) {
      result = await $.classic.UserPromptSubmit({ prompt, source: 'user' })
    }
    await clock.settle()

    expect(result.sessionTitle).toBe('four')
    expect(asked.at(-1)).toBe(titleRequest('four', ['add a  dark mode\ntoggle', 'two', 'three']).prompt)
    expect(renames.at(-1)).toEqual({
      server: 'ccd_session_mgmt',
      tool: 'set_session_title',
      args: { session_id: 'self', title: 'Title 4' },
    })
  })

  test('gives a short follow-up the earlier prompts as context', async ($, on) => {
    const clock = mock.clock(on)
    const asked: string[] = []
    on('classic.UserPromptSubmit', () => ({}))
    on('model.complete', async (_$, e) => {
      asked.push(e.prompt)
      return { value: { isAnswered: true, text: 'AgentManager.start 去重逻辑', usage: { input_tokens: 1, output_tokens: 1, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 } } }
    })
    on('mcp.call', async () => ({ value: { content: [], isError: false } }))

    await $.classic.UserPromptSubmit({ prompt: 'mgr.start 里的 starting / agents / startQueue 是什么', source: 'user' })
    await $.classic.UserPromptSubmit({ prompt: '/reload-plugins', source: 'user' })
    await $.classic.UserPromptSubmit({ prompt: 'task finished', source: 'system' })
    await $.classic.UserPromptSubmit({ prompt: '解释', source: 'user' })
    await clock.settle()

    expect(asked.at(-1)).toBe(titleRequest('解释', ['mgr.start 里的 starting / agents / startQueue 是什么']).prompt)
  })

  test('falls back to the cut title when the model does not answer', async ($, on) => {
    const clock = mock.clock(on)
    const renames: Rename[] = []
    on('classic.UserPromptSubmit', () => ({}))
    on('model.complete', async () => ({
      value: { isAnswered: false, reason: 'empty-reply', usage: { input_tokens: 1, output_tokens: 0, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 } },
    }))
    on('mcp.call', async (_$, e) => {
      renames.push({ server: e.server, tool: e.tool, args: e.args })
      return { value: { content: [], isError: false } }
    })

    await $.classic.UserPromptSubmit({ prompt: 'fix the bug', source: 'user' })
    await clock.settle()

    expect(renames.at(-1)?.args).toEqual({ session_id: 'self', title: 'fix the bug' })
  })

  test('still titles the CLI when the sidebar server is missing', async ($, on) => {
    on('classic.UserPromptSubmit', () => ({}))
    on('mcp.call', async () => ({ deny: 'no such server' }))
    const result = await $.classic.UserPromptSubmit({ prompt: 'fix the bug', source: 'user' })
    expect(result.sessionTitle).toBe('fix the bug')
  })

  test('leaves machine-injected prompts and slash commands untitled', async ($, on) => {
    on('classic.UserPromptSubmit', () => ({}))
    const injected = await $.classic.UserPromptSubmit({ prompt: 'task finished', source: 'system' })
    const slash = await $.classic.UserPromptSubmit({ prompt: '/reload-plugins', source: 'user' })
    expect(injected.sessionTitle).toBeUndefined()
    expect(slash.sessionTitle).toBeUndefined()
  })
})

describe('record', () => {
  test('a title the plugin did not write counts as a rename by hand once the app window has passed', () => {
    const record = remember(remember({ ours: [], since: 0 }, 'cut'), 'Model title')
    expect(renamedByHand(record, 'Model title', APP_TITLE_WINDOW_MS)).toBe(false)
    expect(renamedByHand(record, 'cut', APP_TITLE_WINDOW_MS)).toBe(false)
    expect(renamedByHand(record, 'My name', APP_TITLE_WINDOW_MS - 1)).toBe(false)
    expect(renamedByHand(record, 'My name', APP_TITLE_WINDOW_MS)).toBe(true)
    expect(renamedByHand(record, undefined, APP_TITLE_WINDOW_MS)).toBe(false)
    expect(renamedByHand({ ours: [], since: 0 }, 'My name', APP_TITLE_WINDOW_MS)).toBe(false)
  })

  test('keeps the newest few titles and reads back only a well-formed record', () => {
    let record = { ours: [] as string[], since: 0 }
    for (const title of ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'b']) record = remember(record, title)
    expect(record.ours).toEqual(['c', 'd', 'e', 'f', 'g', 'b'])
    expect(asRecord({ ours: ['a'], since: 1, manual: true })).toEqual({ ours: ['a'], since: 1, manual: true })
    expect(asRecord({ ours: 'a', since: 1 })).toBeUndefined()
    expect(asRecord(undefined)).toBeUndefined()
  })
})

const USAGE = { input_tokens: 1, output_tokens: 1, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 }
const SESSION = 'session-1'

/** A desktop session beneath the plugin: a sidebar title that get_session reads and set_session_title writes. */
function desktop(on: On, options: { store?: Record<string, unknown>; replyAfterMs?: number } = {}) {
  const clock = mock.clock(on)
  mock.store(on, options.store)
  on('session.id', () => ({ value: SESSION }))
  on('classic.UserPromptSubmit', () => ({}))
  let replies = 0
  on('model.complete', async () => {
    const text = `Title ${++replies}`
    if (options.replyAfterMs !== undefined) await clock.sleep(options.replyAfterMs)
    return { value: { isAnswered: true, text, usage: USAGE } }
  })
  const sidebar = { title: 'New session', sets: [] as string[] }
  on('mcp.call', async (_$, e) => {
    if (e.tool === 'set_session_title') {
      sidebar.title = String(e.args.title)
      sidebar.sets.push(sidebar.title)
    }
    const text = e.tool === 'get_session' ? JSON.stringify({ sessionId: 'local_1', title: sidebar.title }) : ''
    return { value: { content: [{ type: 'text', text }], isError: false } }
  })
  return { clock, sidebar }
}

describe('a rename by hand', () => {
  test('stops the plugin from retitling the session', async ($, on) => {
    const { clock, sidebar } = desktop(on)
    await $.classic.UserPromptSubmit({ prompt: 'add dark mode', source: 'user' })
    await clock.settle()
    expect(sidebar.title).toBe('Title 1')

    await clock.advance(APP_TITLE_WINDOW_MS)
    sidebar.title = 'My name'
    const second = await $.classic.UserPromptSubmit({ prompt: 'now fix the login bug', source: 'user' })
    const third = await $.classic.UserPromptSubmit({ prompt: 'and the logout one', source: 'user' })
    await clock.settle()

    expect(second.sessionTitle).toBeUndefined()
    expect(third.sessionTitle).toBeUndefined()
    expect(sidebar.title).toBe('My name')
    expect(sidebar.sets).toEqual(['Title 1'])
  })

  test('is not mistaken for the title the desktop app lands itself after the first prompt', async ($, on) => {
    const { clock, sidebar } = desktop(on)
    await $.classic.UserPromptSubmit({ prompt: 'add dark mode', source: 'user' })
    await clock.settle()
    await clock.advance(5_000)
    sidebar.title = 'Dark mode toggle' // the app's own title, landing after the model's

    await clock.advance(APP_TITLE_WINDOW_MS)
    const second = await $.classic.UserPromptSubmit({ prompt: 'now fix the login bug', source: 'user' })
    await clock.settle()

    expect(second.sessionTitle).toBe('now fix the login bug')
    expect(sidebar.title).toBe('Title 2')
  })

  test('made while the model writes the title keeps the model title out of the sidebar', async ($, on) => {
    const { clock, sidebar } = desktop(on, { replyAfterMs: 3_000 })
    await $.classic.UserPromptSubmit({ prompt: 'add dark mode', source: 'user' })
    await clock.advance(3_000)
    expect(sidebar.title).toBe('Title 1')

    await clock.advance(APP_TITLE_WINDOW_MS)
    await $.classic.UserPromptSubmit({ prompt: 'now fix the login bug', source: 'user' })
    sidebar.title = 'My name'
    await clock.advance(3_000)

    expect(sidebar.title).toBe('My name')
    expect(sidebar.sets).toEqual(['Title 1'])
  })

  test('still holds after a restart', async ($, on) => {
    const { clock, sidebar } = desktop(on, {
      store: { [`session:${SESSION}`]: { ours: ['Title 1'], since: 0, manual: true } },
    })
    sidebar.title = 'My name'
    const result = await $.classic.UserPromptSubmit({ prompt: 'now fix the login bug', source: 'user' })
    await clock.settle()

    expect(result.sessionTitle).toBeUndefined()
    expect(sidebar.sets).toEqual([])
  })

  test('is lifted by /auto-title', async ($, on) => {
    const { clock, sidebar } = desktop(on, {
      store: { [`session:${SESSION}`]: { ours: ['Title 1'], since: 0, manual: true } },
    })
    await clock.advance(APP_TITLE_WINDOW_MS)
    sidebar.title = 'My name'

    const ran = await $.command.run({
      command: 'auto-title',
      args: '',
      origin: { kind: 'composer' },
      presentation: { isFullscreen: false, columns: 80 },
    })
    const result = await $.classic.UserPromptSubmit({ prompt: 'now fix the login bug', source: 'user' })
    await clock.settle()

    expect(ran.text).toContain('back on')
    expect(result.sessionTitle).toBe('now fix the login bug')
    expect(sidebar.title).toBe('Title 1')
  })
})
