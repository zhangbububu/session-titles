import type { On } from 'claude-code'
import { describe, expect, mock, test } from 'claude-code/testing'
import { asLog, earlierPrompts, emptyLog, FIRST_KEPT, logPrompt, PROMPT_CHARS_KEPT, RECENT_KEPT } from './prompts'
import { APP_TITLE_WINDOW_MS, asRecord, isOurs, remember, renamedByHand, unlocked, withPrompt } from './record'
import { askFor, newestTitle, recapRequest, titleFrom, titleFromReply, titleModeOf, titleRequest } from './title'
import { typedPart, typedPartOfCut } from './typed'

/** The `userConfig` value that brings back the titles from the latest prompt alone. */
const LATEST = { options: { titleMode: 'latest' } }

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

  test('takes the title out of a tag the reply wraps it in, and never the tag itself', () => {
    expect(titleFromReply('<current-title>\n登录重试 → 桌面操控\n</current-title>')).toBe('登录重试 → 桌面操控')
    expect(titleFromReply('<title>Repo git pull</title>')).toBe('Repo git pull')
    expect(titleFromReply('<current-title>\nOld title\n</current-title>\nOld title → new subject')).toBe('Old title → new subject')
    expect(titleFromReply('<current-title>\nCut off by the token cap')).toBe('Cut off by the token cap')
    for (const reply of ['<current-title>', '<', '<re', '<reasoning>Latest message: "解释"', '<earlier> messages are not shown here']) {
      expect(titleFromReply(reply)).toBeUndefined()
    }
  })

  test('keeps a tag that is what the title is about', () => {
    expect(titleFromReply('<Button> 组件样式修复')).toBe('<Button> 组件样式修复')
    expect(titleFromReply('修复 <title> 标签缺失')).toBe('修复 <title> 标签缺失')
  })
})

type Rename = { server: string; tool: string; args: Record<string, unknown> }

describe('classic.UserPromptSubmit', () => {
  test('in latest mode, cuts the CLI title and asks the model for the sidebar title from the latest prompt', LATEST, async ($, on) => {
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

  test('in latest mode, gives a short follow-up the earlier prompts as context', LATEST, async ($, on) => {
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

  test('is not mistaken for the title the desktop app lands itself after the first prompt', LATEST, async ($, on) => {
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

  test('is lifted by /auto-title', LATEST, async ($, on) => {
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

describe('prompt log', () => {
  test('keeps the first prompts and the newest ones, each on one line and cut, and counts the rest', () => {
    let log = emptyLog()
    for (let i = 1; i <= 12; i++) log = logPrompt(log, `p${i}\n  more`)
    expect(log.first).toEqual(['p1 more', 'p2 more', 'p3 more'])
    expect(log.recent).toEqual(['p8 more', 'p9 more', 'p10 more', 'p11 more', 'p12 more'])
    expect(log.count).toBe(12)
    expect(log.first.length).toBe(FIRST_KEPT)
    expect(log.recent.length).toBe(RECENT_KEPT)
    expect(logPrompt(emptyLog(), 'a'.repeat(2000)).first[0]?.length).toBe(PROMPT_CHARS_KEPT)
  })

  test('hands back the prompts before the latest one, and how many were dropped between', () => {
    let log = emptyLog()
    for (const p of ['a', 'b']) log = logPrompt(log, p)
    expect(earlierPrompts(log)).toEqual({ first: ['a'], omitted: 0, recent: [] })
    for (const p of ['c', 'd', 'e', 'f', 'g', 'h', 'i', 'j']) log = logPrompt(log, p)
    expect(earlierPrompts(log)).toEqual({ first: ['a', 'b', 'c'], omitted: 2, recent: ['f', 'g', 'h', 'i'] })
  })

  test('reads back only a well-formed log', () => {
    expect(asLog({ first: ['a'], recent: [], count: 1 })).toEqual({ first: ['a'], recent: [], count: 1 })
    expect(asLog({ first: 'a', recent: [], count: 1 })).toBeUndefined()
    expect(asLog({ first: [], recent: [1], count: 1 })).toBeUndefined()
  })

  test('rides in the session record, through a lock and its lifting', () => {
    const record = withPrompt({ ours: ['t'], since: 0, manual: true }, 'add dark mode')
    expect(asRecord(record)).toEqual({ ours: ['t'], since: 0, manual: true, prompts: { first: ['add dark mode'], recent: [], count: 1 } })
    expect(asRecord({ ours: [], since: 0, prompts: 'x' })).toEqual({ ours: [], since: 0 })
    expect(unlocked(record)).toEqual({ ours: ['t'], since: 0, prompts: { first: ['add dark mode'], recent: [], count: 1 } })
  })
})

describe('recapRequest', () => {
  test('lays out the current title, the first prompts, the gap, the newer ones and the latest', () => {
    const { prompt } = recapRequest('解释\n这个', { first: ['add dark\n mode'], omitted: 3, recent: ['fix login'] }, 'Dark mode')
    expect(prompt).toBe(
      '<current-title>\nDark mode\n</current-title>\n' +
        '<prompt>\nadd dark mode\n</prompt>\n' +
        '<omitted messages="3"/>\n' +
        '<prompt>\nfix login\n</prompt>\n' +
        '<latest>\n解释\n这个\n</latest>',
    )
    expect(recapRequest('fix it', { first: [], omitted: 0, recent: [] }).prompt).toBe('<latest>\nfix it\n</latest>')
  })

  test('asks for a recap that keeps the goal in view, with concrete subjects', () => {
    const { system } = recapRequest('fix it', { first: [], omitted: 0, recent: [] })
    expect(system).toContain('recap')
    expect(system).toContain('overall goal')
    expect(system).toContain('concrete subjects')
    expect(system).toContain('代码解释')
    expect(system).toContain('at most one arrow')
    expect(system).toContain('at most 9 words') // 9 words fit the 60-character cap; 12 often did not
  })

  test('recap is the default mode; latest is the only other one', () => {
    expect(titleModeOf(undefined)).toBe('recap')
    expect(titleModeOf('nonsense')).toBe('recap')
    expect(titleModeOf('latest')).toBe('latest')
    const earlier = { first: ['a'], omitted: 0, recent: ['b'] }
    expect(askFor('latest', 'c', earlier)).toEqual(titleRequest('c', ['a', 'b']))
    expect(askFor('recap', 'c', earlier, 'T')).toEqual(recapRequest('c', earlier, 'T'))
  })
})

/** A desktop session whose model call records what it was asked. */
function recapDesktop(on: On, options: { store?: Record<string, unknown>; answer?: boolean } = {}) {
  const clock = mock.clock(on)
  mock.store(on, options.store)
  on('session.id', () => ({ value: SESSION }))
  on('classic.UserPromptSubmit', () => ({}))
  const asked: string[] = []
  on('model.complete', async (_$, e) => {
    asked.push(e.prompt)
    if (options.answer === false) return { value: { isAnswered: false, reason: 'empty-reply', usage: USAGE } }
    return { value: { isAnswered: true, text: `Recap ${asked.length}`, usage: USAGE } }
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
  return { clock, sidebar, asked }
}

describe('recap mode', () => {
  test('asks for a recap of the first prompts, the newer ones and the latest, with the current title', async ($, on) => {
    const { clock, sidebar, asked } = recapDesktop(on)
    const prompts = ['把插件列出来', 'p2', 'p3', 'p4', 'p5', 'p6', 'p7', 'p8', 'p9', '改成 recap']
    for (const prompt of prompts) {
      await $.classic.UserPromptSubmit({ prompt, source: 'user' })
      await clock.settle()
    }

    expect(asked.at(-1)).toBe(
      recapRequest('改成 recap', { first: ['把插件列出来', 'p2', 'p3'], omitted: 2, recent: ['p6', 'p7', 'p8', 'p9'] }, 'Recap 9').prompt,
    )
    expect(sidebar.title).toBe('Recap 10')
  })

  test('cuts the first prompt for the CLI, then keeps the session title there until the next recap lands', async ($, on) => {
    const { clock } = recapDesktop(on)
    const first = await $.classic.UserPromptSubmit({ prompt: 'add a dark mode toggle', source: 'user' })
    await clock.settle()
    const second = await $.classic.UserPromptSubmit({ prompt: '解释', source: 'user' })

    expect(first.sessionTitle).toBe('add a dark mode toggle')
    expect(second.sessionTitle).toBe('Recap 1')
  })

  test('keeps the session title in the sidebar when the model gives no recap', async ($, on) => {
    const { clock, sidebar } = recapDesktop(on, { answer: false })
    await $.classic.UserPromptSubmit({ prompt: 'add a dark mode toggle', source: 'user' })
    await clock.settle()
    await $.classic.UserPromptSubmit({ prompt: 'now the login bug', source: 'user' })
    await clock.settle()

    expect(sidebar.title).toBe('add a dark mode toggle')
  })

  test('remembers the prompts across a restart', async ($, on) => {
    const prompts = { first: ['add dark mode'], recent: [], count: 1 }
    const { clock, sidebar, asked } = recapDesktop(on, { store: { [`session:${SESSION}`]: { ours: ['Dark mode'], since: 0, prompts } } })
    sidebar.title = 'Dark mode'
    await clock.advance(APP_TITLE_WINDOW_MS)
    await $.classic.UserPromptSubmit({ prompt: '解释', source: 'user' })
    await clock.settle()

    expect(asked.at(-1)).toBe(recapRequest('解释', { first: ['add dark mode'], omitted: 0, recent: [] }, 'Dark mode').prompt)
  })

  test('keeps logging prompts while renamed by hand, so /auto-title recaps them all', async ($, on) => {
    const { clock, sidebar, asked } = recapDesktop(on)
    await $.classic.UserPromptSubmit({ prompt: 'add dark mode', source: 'user' })
    await clock.settle()
    await clock.advance(APP_TITLE_WINDOW_MS)
    sidebar.title = 'My name'
    await $.classic.UserPromptSubmit({ prompt: 'now fix the login bug', source: 'user' })
    await clock.settle()
    expect(asked.length).toBe(1) // a locked session costs no model call
    expect(sidebar.title).toBe('My name')

    await $.command.run({
      command: 'auto-title',
      args: '',
      origin: { kind: 'composer' },
      presentation: { isFullscreen: false, columns: 80 },
    })
    await $.classic.UserPromptSubmit({ prompt: 'and logout', source: 'user' })
    await clock.settle()

    expect(asked.at(-1)).toBe(
      recapRequest('and logout', { first: ['add dark mode', 'now fix the login bug'], omitted: 0, recent: [] }, 'My name').prompt,
    )
    expect(sidebar.title).toBe('Recap 2')
  })
})

describe('latest mode', () => {
  test('takes the earlier prompts from the store after a restart', LATEST, async ($, on) => {
    const prompts = { first: ['mgr.start 是什么'], recent: [], count: 1 }
    const { clock, sidebar, asked } = recapDesktop(on, { store: { [`session:${SESSION}`]: { ours: ['T'], since: 0, prompts } } })
    sidebar.title = 'T'
    await clock.advance(APP_TITLE_WINDOW_MS)
    const result = await $.classic.UserPromptSubmit({ prompt: '解释', source: 'user' })
    await clock.settle()

    expect(result.sessionTitle).toBe('解释')
    expect(asked.at(-1)).toBe(titleRequest('解释', ['mgr.start 是什么']).prompt)
  })
})

describe('a prompt sent while the plugin reads the sidebar', () => {
  test('stays in the log when the app title is adopted meanwhile', async ($, on) => {
    const clock = mock.clock(on)
    mock.store(on)
    on('session.id', () => ({ value: SESSION }))
    on('classic.UserPromptSubmit', () => ({}))
    const asked: string[] = []
    on('model.complete', async (_$, e) => {
      asked.push(e.prompt)
      return { value: { isAnswered: true, text: `Recap ${asked.length}`, usage: USAGE } }
    })
    const sidebar = { title: 'New session', slow: false }
    on('mcp.call', async (_$, e) => {
      if (e.tool === 'set_session_title') sidebar.title = String(e.args.title)
      if (e.tool === 'get_session' && sidebar.slow) await clock.sleep(1_000)
      const text = e.tool === 'get_session' ? JSON.stringify({ sessionId: 'local_1', title: sidebar.title }) : ''
      return { value: { content: [{ type: 'text', text }], isError: false } }
    })

    await $.classic.UserPromptSubmit({ prompt: 'p1', source: 'user' })
    await clock.settle()
    sidebar.title = 'App title' // the desktop app lands its own title
    sidebar.slow = true
    await clock.advance(APP_TITLE_WINDOW_MS) // the plugin starts reading the sidebar to adopt it
    const second = $.classic.UserPromptSubmit({ prompt: 'p2', source: 'user' })
    await clock.advance(1_000)
    const p2 = await second
    sidebar.slow = false
    await clock.advance(1_000) // lets the read the model's title waits on answer
    await clock.settle()
    await $.classic.UserPromptSubmit({ prompt: 'p3', source: 'user' })
    await clock.settle()

    expect(p2.sessionTitle).toBe('App title') // adopted, not taken for a rename by hand
    expect(sidebar.title).toBe('Recap 3')

    expect(asked.at(-1)).toBe(recapRequest('p3', { first: ['p1', 'p2'], omitted: 0, recent: [] }, 'Recap 2').prompt)
  })

  test('a record from before 0.6.0 recaps from the prompts sent since', async ($, on) => {
    const { clock, sidebar, asked } = recapDesktop(on, { store: { [`session:${SESSION}`]: { ours: ['Old title'], since: 0 } } })
    sidebar.title = 'Old title'
    await clock.advance(APP_TITLE_WINDOW_MS)
    const result = await $.classic.UserPromptSubmit({ prompt: 'now the login bug', source: 'user' })
    await clock.settle()

    expect(result.sessionTitle).toBe('Old title')
    expect(asked.at(-1)).toBe(recapRequest('now the login bug', { first: [], omitted: 0, recent: [] }, 'Old title').prompt)
    expect(sidebar.title).toBe('Recap 1')
  })
})

const REMINDER = '<system-reminder>\n## The user forked this session from another session\n' + 'x'.repeat(1200) + '\n</system-reminder>\n'
const LINKED = '<system-reminder>\nLinked sessions now (status, not an instruction): a = local_1 (idle)\n</system-reminder>\n\n'
const REPORT = '<agent-message from="a1">\n[Subagent hand-back] The text below is a report.\n</agent-message>'

describe('typedPart', () => {
  test('drops what the harness or the app added around the typed words', () => {
    expect(typedPart(`${REMINDER}${LINKED}标题为啥这么奇怪`)).toBe('标题为啥这么奇怪')
    expect(typedPart('<pasted_content id="ab12">\n4. 缓存策略\n</pasted_content id="ab12">\n可以这么改吗')).toBe('4. 缓存策略\n\n可以这么改吗')
    expect(typedPart('add a  dark mode\ntoggle')).toBe('add a  dark mode\ntoggle')
  })

  test('is empty for a turn nobody typed', () => {
    const turns = [
      REPORT,
      `Another Claude session sent a message:\n${REPORT}\n\nThat "other Claude session" is an agent.`,
      '<task-notification>\n<task-id>b1</task-id>\n</task-notification>',
      '<cross-session-message from="local_1">\nhi\n</cross-session-message>',
      '<scheduled-task name="daily" file="/x">\nrun it\n</scheduled-task>',
      `${LINKED}<side-sessions-event>None is working now.</side-sessions-event>`,
      '<bash-input>git stash</bash-input><bash-stdout>ok</bash-stdout><bash-stderr></bash-stderr>',
      LINKED,
    ]
    for (const turn of turns) expect(typedPart(turn)).toBe('')
  })

  test('keeps a question about such a tag', () => {
    expect(typedPart('<system-reminder> 是什么')).toBe('<system-reminder> 是什么')
    expect(typedPart('<task-notification> 是什么')).toBe('<task-notification> 是什么')
    expect(typedPart('为什么会收到 <agent-message from="a1"> 这种消息')).toBe('为什么会收到 <agent-message from="a1"> 这种消息')
  })

  test('drops a stored entry whose block lost its closing tag to the cut', () => {
    expect(typedPartOfCut('<system-reminder> ## The user forked this session from anot…')).toBe('')
    expect(typedPartOfCut('<cross-session-message from="local_00000000-0000-4000-…')).toBe('')
    expect(typedPartOfCut('<bash-input>git stash</bash-input><bash-s')).toBe('')
    expect(typedPartOfCut('fix login')).toBe('fix login')
  })
})

describe('text nobody typed', () => {
  test('stays out of the title, the request and the log when it comes with a typed prompt', async ($, on) => {
    const { clock, asked } = recapDesktop(on)
    const first = await $.classic.UserPromptSubmit({ prompt: `${REMINDER}${LINKED}标题为啥这么奇怪`, source: 'user' })
    await clock.settle()
    await $.classic.UserPromptSubmit({ prompt: `${LINKED}修插件`, source: 'user' })
    await clock.settle()

    expect(first.sessionTitle).toBe('标题为啥这么奇怪')
    expect(asked).toEqual([
      recapRequest('标题为啥这么奇怪', { first: [], omitted: 0, recent: [] }).prompt,
      recapRequest('修插件', { first: ['标题为啥这么奇怪'], omitted: 0, recent: [] }, 'Recap 1').prompt,
    ])
  })

  test('leaves the title alone when it is the whole turn, whatever the source says', async ($, on) => {
    const { clock, sidebar, asked } = recapDesktop(on)
    const result = await $.classic.UserPromptSubmit({ prompt: REPORT, source: 'user' })
    await clock.settle()

    expect(result.sessionTitle).toBeUndefined()
    expect(asked).toEqual([])
    expect(sidebar.sets).toEqual([])
  })

  test('is dropped from a log an older version kept', () => {
    const cut = '<system-reminder> ## The user forked this session'
    expect(asLog({ first: [cut, 'a', 'b'], recent: ['c', '<agent-message from="a1"> [Subagent', 'd'], count: 9 })).toEqual({
      first: ['a', 'b', 'c'],
      recent: ['d'],
      count: 7,
    })
  })
})

describe('a title with angle brackets', () => {
  /** The desktop app hands a title back with its angle brackets escaped. */
  function escapingDesktop(on: On, reply: string, options: { store?: Record<string, unknown>; title?: string } = {}) {
    const clock = mock.clock(on)
    const store = mock.store(on, options.store)
    on('session.id', () => ({ value: SESSION }))
    on('classic.UserPromptSubmit', () => ({}))
    on('model.complete', async () => ({ value: { isAnswered: true, text: reply, usage: USAGE } }))
    const sidebar = { title: options.title ?? 'New session', sets: [] as string[] }
    on('mcp.call', async (_$, e) => {
      if (e.tool === 'set_session_title') {
        sidebar.title = String(e.args.title)
        sidebar.sets.push(sidebar.title)
      }
      const title = sidebar.title.replace(/[<＜]/g, '&lt;').replace(/[>＞]/g, '&gt;')
      const text = e.tool === 'get_session' ? JSON.stringify({ sessionId: 'local_1', title }) : ''
      return { value: { content: [{ type: 'text', text }], isError: false } }
    })
    return { clock, sidebar, store }
  }

  test('is not taken for a rename by hand', async ($, on) => {
    const { clock, sidebar } = escapingDesktop(on, '修复 <Button> 样式')
    await $.classic.UserPromptSubmit({ prompt: '修一下按钮', source: 'user' })
    await clock.settle()
    await clock.advance(APP_TITLE_WINDOW_MS)
    const second = await $.classic.UserPromptSubmit({ prompt: '再改一下颜色', source: 'user' })
    await clock.settle()

    expect(second.sessionTitle).toBe('修复 <Button> 样式')
    expect(sidebar.sets.length).toBe(2)
  })

  test('counts as the plugin\'s in any spelling the app gives its brackets', () => {
    const record = { ours: ['数量 ＜500 行', 'a <b>'], since: 0 }
    expect(isOurs(record, '数量 &lt;500 行')).toBe(true)
    expect(isOurs(record, 'a <b>')).toBe(true)
    expect(isOurs(record, 'My <name>')).toBe(false)
  })

  test('a session locked over it before 0.6.1 is titled again, from its last real title', async ($, on) => {
    const prompts = { first: ['写周报'], recent: [], count: 1 }
    const ours = ['周报', '<current-title>']
    const { clock, sidebar } = escapingDesktop(on, '周报 → 图表', {
      store: { [`session:${SESSION}`]: { ours, since: 0, manual: true, prompts } },
      title: '<current-title>',
    })
    await clock.advance(APP_TITLE_WINDOW_MS)
    const result = await $.classic.UserPromptSubmit({ prompt: '加到第 4 节', source: 'user' })
    await clock.settle()

    expect(result.sessionTitle).toBe('周报')
    expect(sidebar.title).toBe('周报 → 图表')
  })

  test('newestTitle skips bare tags and text nobody typed', () => {
    expect(newestTitle(['Good', '<system-reminder> ## The user forked…', '<current-title>'])).toBe('Good')
    expect(newestTitle(['<current-title>A → B</current-title>'])).toBe('A → B')
    expect(newestTitle(['<current-title>'])).toBeUndefined()
  })
})
