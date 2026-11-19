# session-titles

A [Claude Code](https://claude.com/claude-code) plugin marketplace for mods that keep session titles meaningful.

<p align="center">
  <img src="images/demo.svg" width="760" alt="Each prompt first becomes the session title cut to 60 characters, then Haiku rewrites it as a short title that follows the latest prompt">
</p>

## last-prompt-title

Retitles the session every time you send a prompt, so the sidebar tells you what each session is about right now, not what it was about when it started.

- **CLI title**: your prompt collapsed to one line and cut to 60 characters, set at once.
- **Desktop sidebar title**: a short title Haiku writes from your latest prompt, with your previous three prompts as context so a bare follow-up like "explain" still gets a title naming the code or task it is about, set a few seconds later without holding up the turn. If the model gives no answer within 15 seconds, the sidebar gets the cut prompt instead.

Only prompts you type count. Slash commands, empty prompts and machine-injected turns (task notifications, loop wakeups, SDK calls) leave the title alone.

**Rename a session by hand and it keeps your title.** Before each retitle the plugin reads the sidebar title. If that title is not one the plugin wrote, the plugin leaves the session alone from then on, restarts and resumes included. Run `/auto-title` in that session to hand it back.

### Install

```
/plugin marketplace add zhangbububu/session-titles
/plugin install last-prompt-title@session-titles
```

Then start a new session (or restart Claude Code) so it loads.

### Good to know

- **Needs a Claude Code build with function hooks** (`classic.UserPromptSubmit`, `$.model`, `$.mcp`). Developed on 2.1.289; older builds won't load it.
- **The sidebar title is desktop-only.** It's set through the desktop app's `ccd_session_mgmt` server. In a terminal session only the CLI title changes.
- **One extra Haiku call per prompt**, billed to your own account the way the session's requests are. It's a small request (`effort: low`, at most 64 output tokens).
- **What the model sees**: the first 1,000 characters of your latest prompt and nothing else. It goes to the same API the session already uses.
- **Renames by hand are seen in the desktop app only.** A terminal session has no sidebar to read, so there the CLI title still follows each prompt, as before.
- **The first 30 seconds of a session are an exception.** The desktop app also titles a new session itself, shortly after its first prompt, and its title can land after the plugin's. Whatever title stands 30 seconds after the first prompt counts as the app's, so a rename by hand inside that window is overwritten once; rename again and it sticks.
- **A session renamed by hand before 0.5.0** is retitled once on its next prompt, since the plugin has no record of it yet.
- **What it stores**: per session, the last few titles it wrote and whether you took over, in the plugin's own store under your Claude Code configuration folder (the newest 1,000 sessions).

### Develop

```
claude plugin validate plugins/last-prompt-title
claude plugin test plugins/last-prompt-title
```

## License

[MIT](./LICENSE)
