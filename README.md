# session-titles

A [Claude Code](https://claude.com/claude-code) plugin marketplace for mods that keep session titles meaningful.

<p align="center">
  <img src="images/demo.svg" width="760" alt="Each prompt first becomes the session title cut to 60 characters, then Haiku rewrites it as a short title that follows the latest prompt">
</p>

## last-prompt-title

Retitles the session every time you send a prompt. By default the title is a recap of the whole session, so you can still tell what a session was for after twenty follow-ups; set it to follow your latest prompt alone if you prefer.

- **Desktop sidebar title**: a short title Haiku writes a few seconds after each prompt, without holding up the turn.
  - **`recap`** (the default): a recap of your prompts in this session. Haiku sees your first three prompts, which usually say what the session is for, your newest five, and the title the session has now, and writes one title that keeps the goal in view. When the work has moved on to a different subject it adds that subject after an arrow, for example `Plugin list → recap titles`. If the model gives no answer within 15 seconds, the title stays as it was.
  - **`latest`**: a title for your latest prompt, with your previous three prompts as context, so a bare follow-up like "explain" still gets a title naming the code or task it is about. If the model gives no answer within 15 seconds, the sidebar gets the cut prompt instead.
- **CLI title**: in `recap` mode, your first prompt cut to 60 characters, then the latest recap, one prompt behind the sidebar. In `latest` mode, each prompt collapsed to one line and cut to 60 characters, set at once.

Only prompts you type count. Slash commands, `!` commands, empty prompts and machine-injected turns (task notifications, subagent reports, messages from other sessions, scheduled tasks, loop wakeups, SDK calls) leave the title alone. Text the app adds around a prompt you typed, such as the note a forked session starts with, is left out too.

**Rename a session by hand and it keeps your title.** Before each retitle the plugin reads the sidebar title. If that title is not one the plugin wrote, the plugin leaves the session alone from then on, restarts and resumes included. Run `/auto-title` in that session to hand it back.

### Choose the mode

The plugin's `titleMode` option is a row in `/config`: pick `recap` or `latest` there. Or set it in `~/.claude/settings.json`:

```json
"pluginConfigs": {
  "last-prompt-title@session-titles": { "options": { "titleMode": "latest" } }
}
```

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
- **What the model sees**: the first 1,000 characters you typed or pasted in your latest prompt, and the first 300 characters of each earlier prompt the plugin kept (in `recap` mode also the session's current title). It goes to the same API the session already uses.
- **Renames by hand are seen in the desktop app only.** A terminal session has no sidebar to read, so there the CLI title still follows each prompt, as before.
- **The first 30 seconds of a session are an exception.** The desktop app also titles a new session itself, shortly after its first prompt, and its title can land after the plugin's. Whatever title stands 30 seconds after the first prompt counts as the app's, so a rename by hand inside that window is overwritten once; rename again and it sticks.
- **A session renamed by hand before 0.5.0** is retitled once on its next prompt, since the plugin has no record of it yet.
- **What it stores**: per session, the last few titles it wrote, whether you took over, and your first three and newest five prompts (300 characters each), in the plugin's own store under your Claude Code configuration folder (the newest 1,000 sessions). The prompts are kept so a recap still knows the session's goal after a restart or a resume.
- **Titles with angle brackets locked a session before 0.6.1**: the app hands `<` and `>` back escaped, and the plugin took that for a rename by hand. Such a session is titled again on its next prompt.
- **Sessions started before 0.6.0** have no prompts on record, so their recap starts from the first prompt you send after the update.

### Develop

```
claude plugin validate plugins/last-prompt-title
claude plugin test plugins/last-prompt-title
```

## License

[MIT](./LICENSE)
