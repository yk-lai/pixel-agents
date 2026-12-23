# Custom changes

This is a private, modified copy of
[pixel-agents](https://github.com/pixel-agents-hq/pixel-agents) (MIT). The
changes below are not meant to go upstream.

## Branches and remotes

- `main` mirrors `upstream/main` exactly. Never commit to it.
- `custom` is `main` plus the changes below. This is the branch to run.
- `upstream` is the original repo, fetch only (push URL is `DISABLED`).
- `origin` is this private repo.

Sync with upstream:

```bash
git fetch upstream
git checkout main && git merge --ff-only upstream/main && git push origin main
git checkout custom && git rebase main
git push --force-with-lease origin custom
```

## Changes

### 1. Agent labels, idle hiding and /btw side chats

Why: the office got crowded with agents named only by folder, with old
sessions that had stopped, and with short /btw side chats.

- **Chat title as label.** A new `agentTitle` server message
  (`core/asyncapi.yaml`, regenerated `core/src/messages.ts`) sends each
  agent's conversation title on connect and every 30 s (an empty title after a
  /clear, until the new chat is titled). The office label shows it. Titles go
  to read-only (view-only) clients too, by choice: a title can be your own
  prompt text, but this office listens on loopback only. (The folder name no longer
  shows once an agent has a title: the tag's tooltip can't appear, since the
  tag ignores the mouse.)
- **Hide idle agents.** An adopted (external) agent whose transcript has had
  no new data for 24 hours leaves the office. It comes back as soon as the
  session acts again. `PIXEL_AGENTS_IDLE_HIDE_MS` changes the limit; `0` turns
  it off. Agents launched from the office are never hidden, nor is one still
  waiting on you (an approval, or a tool still open, such as a question). The
  check also runs once when agents are restored at startup.
- **Hide /btw side chats.** The Claude desktop app forks a side chat into its
  own transcript and gives it a `custom-title` record `btw: <question>`. Such
  sessions are not adopted, and are hidden for good if they get that title
  later. Only that record counts: a prompt or generated title starting with
  "btw" does not. The check is the provider's optional
  `HookProvider.isHiddenSession` (`core/src/provider.ts`), which the Claude
  provider implements in `providers/hook/claude/conversationTitle.ts`.

Main code: `server/src/agentTitlesAndIdle.ts`. Small hooks in
`server/src/agentRuntime.ts`, `server/src/fileWatcher.ts`,
`server/src/clientMessageHandler.ts`, `server/src/constants.ts`,
`server/src/usageLimits.ts` (`PRIVILEGED_BROADCAST_TYPES`),
`webview-ui/src/hooks/useExtensionMessages.ts` and
`webview-ui/src/office/components/ToolOverlay.tsx`.

### 2. Idle agents rest in the Lounge

Why: idle agents sitting at their desks looked the same as busy ones.

- If the layout has an Area labelled `Lounge` (any case), an agent whose turn
  ends walks there, takes a free lounge seat (or stands), and wanders only
  inside the lounge. It walks back to its desk when work comes.
- An agent holds its lounge seat while walking to it and sitting on it, and
  lets it go when it stands up, walks anywhere else (say, sent to its desk
  by a click), gets work, or the layout changes.
- Two agents never share a lounge seat, and no seat picker (a new agent, a
  teammate seated by its lead, a resumed conversation's old seat, a
  click-move) gives out a chair another agent rests on (`isSeatFree`).
- A lounge seat is never an agent's desk while another seat is free. One
  rule, `seatPool` in `officeState.ts`, gives every seat picker the seats an
  agent may take: free desks, plus free lounge seats only when no desk is
  free or when the agent's Directory is mapped to the Lounge Area. (Two
  pickers stay desk-only or free-form: a teammate moved next to its lead
  only ever moves to a desk, and a click-move goes where you click.) Before
  this, an agent with a sofa as its "desk" worked on the sofa and looked like
  it was resting (2026-12-15).
  - A saved lounge seat (picked before the layout grew more desks) is passed
    over for a desk when the office loads, and a layout change moves the
    agent off it. With every desk taken, the agent keeps its own sofa.
    On page load, agents whose saved seat is a desk are seated first
    (`restoreAgents`), so a sofa saver never takes someone else's desk.
  - A reconnect never trades an agent's desk for a lounge seat the server
    saved (a stale pick), so two open offices can briefly disagree.
  - Limits: clicking an agent onto a sofa works, but it moves back to a desk
    when it next works or the office reloads.
- With more agents than desks, the extra ones get a sofa as their desk. When
  one of them works, it takes a free desk, else swaps seats with an agent at
  rest (`moveSofaWorkersToDesks`, checked every frame). The agent at rest gets
  a desk back the same way when it works. So an agent works on a sofa only
  while every desk holder is working. An agent mapped to the Lounge Area
  keeps its sofa. (2026-12-22: 13 agents, 12 desks, and one worked on a sofa
  while most desk holders rested.)
- If the Lounge can't be reached, idle agents wander the office as before.
- With no Lounge area, agents rest at their desks as before.
- With a Lounge, an idle agent restored when the office loads goes there at
  once, instead of first resting 2-4 minutes at its desk (`restAgent`).
- A lead whose helper (a background sub-agent character) is still in the
  office counts as busy: it stays seated at its desk, not typing, and walks
  back from the lounge when a helper starts (`Character.helpersWorking`, set
  each frame in `officeState.update`). Upstream's `helperFollow.test.ts`
  expected such a lead to wander off; that one assertion was changed.

Main code: `webview-ui/src/office/engine/characters.ts` (state machine) and
`webview-ui/src/office/engine/officeState.ts` (finds the lounge and its free
seats). Label constant `LOUNGE_AREA_LABEL` in `webview-ui/src/constants.ts`.
Tests: `webview-ui/test/loungeRest.test.ts`. Note added to `CLAUDE.md`.

The Lounge area itself is painted in the layout editor and saved in
`~/.pixel-agents/layout.json`, which is not in this repo. That layout also
has both rooms extended 9 rows down: the office gets a second set of desks
(12 desk seats in all), the coffee
room a second sofa group (the black-and-white kitchen strip moved to its
foot), and the doorway between them sits mid-wall.

### 3. Shorter, smaller status labels

Why: the label showed raw shell commands and took up a lot of the office.

- A Bash tool's label uses Claude's own one-line description of the command
  ("Running: Start the dev server"), cut at 40 characters. Commands without a
  description still show the command, cut at 30 as before.
- The label box above a character is smaller: text 18px (was 22), sub-agent
  text 16px (was 20), team role 14px (was 18), and less padding. (Its title
  line is gone: the title is in the name tag, see 4.)

Code: `formatToolStatus` in `server/src/providers/hook/claude/claude.ts`
(test in `server/__tests__/claude.test.ts`) and the label panel in
`webview-ui/src/office/components/ToolOverlay.tsx`.

### 4. Name tags always shown

Why: you had to hover each agent to see which chat it was.

- Every agent (not sub-agents) always has a small name tag over its head:
  its chat title, or its folder name before the chat has a title.
- Hovering or selecting an agent shows the status box above the name tag.
  The box shows only the status (and team role); the title line moved out
  of it into the tag.
- Size constants `NAME_TAG_HEIGHT_PX` / `NAME_TAG_GAP_PX` in
  `webview-ui/src/constants.ts`; code in
  `webview-ui/src/office/components/ToolOverlay.tsx`.

### 5. "!" bubble when an agent needs you

Why: an agent blocked on you should stand out.

- An agent waiting for an approval, or one that asked you a question
  (`AskUserQuestion`), shows a round white speech bubble with a dark "!" over its head until you answer.
  It replaces upstream's amber "..." permission bubble.
- An agent that simply finished its turn keeps the green checkmark.
- Sprite `webview-ui/src/office/sprites/bubble-attention.json`
  (`BUBBLE_ATTENTION_SPRITE`); the question check matches the status text
  `ASKING_USER_STATUS` in `webview-ui/src/constants.ts`, which must equal the
  Claude provider's `formatToolStatus('AskUserQuestion')`.

### 6. Delete sends an idle agent away until it acts

Why: clear finished agents out of the office without closing their sessions.

- Select an agent and press Delete (or Backspace). If it is idle, it leaves
  with the despawn effect (`despawnIdleAgent` client message; server
  `AgentRuntime.despawnIdleAgent`, which retires it like a long-idle agent).
  A busy agent (working, an open tool or approval, a live background spawn or
  teammate), a teammate itself, or an agent launched from the office's own
  terminal is left alone; the page checks first (`office/despawn.ts`) and the
  server checks again.
- Its transcript is parked at its size then (`parkTranscript` in
  `server/src/fileWatcher.ts`): the scans adopt any transcript written in the
  last 10 minutes, so a just-idle agent used to come straight back. A parked
  transcript is adopted again only once it grows (tests in
  `server/__tests__/parkedTranscripts.test.ts`).
- It comes back (spawn effect) the moment its session acts again. Any adopted
  session the office has seen before now returns in its remembered look and
  asks for its old seat (`conversationLook`, as a resumed conversation does).
- An agent the office adopts while running (an outside chat, or a despawned
  one coming back) starts at rest, as a restored one does
  (`useExtensionMessages`, `agentCreated` with `isExternal`). It used to start
  "active" and, with no status until its next turn, sat at its desk as busy
  where Delete refused it.
- A read-only (view-only) page draws no × on the labels or the agent cards
  and ignores Delete, since the server refuses those anyway.

### 7. A /compact no longer leaves an agent "working"

Why: Orchestrator stayed at its desk as busy after a `/compact`.

- A compaction writes user records Claude Code made itself: the summary
  (`isCompactSummary`), a meta caveat (`isMeta`), the `/compact` echo
  (`<command-name>`) and its output (`<local-command-stdout>`). The transcript
  parser read each as a new prompt, which starts a turn, and no Stop hook ever
  ends a local command's "turn". Those records are now skipped as turn starts
  (`isHarnessUserRecord` in `server/src/transcriptParser.ts`; tests in
  `server/__tests__/harnessUserRecords.test.ts`). A slash command that does
  run the model still gets its turn from the tool and Stop events after it.
- This is an upstream bug too, so it is a candidate to send upstream.

### 8. Click an agent to read its chat

Why: see what an agent is doing or said without finding its window.

- Selecting an agent (its character or its card) opens a read-only panel over
  the office with its chat: your prompts, its replies and one
  line per tool call (the same one-line summaries as the status label). It
  follows new lines live (polled once a second) unless you scroll up. The x
  hides it until you select another agent. A sub-agent shows its lead's chat.
- Not shown for an agent launched from the office's own + (its terminal is
  in the right-hand drawer), on view-only pages, on the phone layout or in
  the layout editor.
- Server: `server/src/agentChat.ts` (`ChatWatch`, one per connection, reads
  the transcript's tail and then each new line; `chatEntriesOf` turns a
  transcript line into entries and skips tool results, a lead's sub-agent
  (sidechain) turns and records Claude Code wrote itself; a teammate's own
  all-sidechain transcript is shown). Protocol: `watchAgentChat` (client) and
  `agentChat` (server). Only tokened pages may watch, since a chat holds
  whatever was typed into it.
- The panel is centred and 80% of the office's width and height. Drag any
  edge or corner to resize it (it stays centred); the size is kept per
  browser, and a double-click on its header puts it back to 80%. Messages
  are in the system font (`.chat-panel-text` in `index.css`); the header and
  the tool lines keep the pixel font.
- Replies are rendered as markdown: bold, italic, inline code, code blocks,
  headings, lists, tables, quotes, rules and links (http, https and mailto
  only; `_` inside a word, as in snake_case, and unpaired stars, as in
  `src/**/*.ts`, stay as typed). It is a small parser of our own (`chatMarkdownParser.ts`, tests in
  `webview-ui/test/chatMarkdownParser.test.ts`) that builds React elements
  (`ChatMarkdown.tsx`), never HTML, so a chat can't inject markup. Your own
  messages stay as typed.
- Each message shows when it was written ("sent at 16:02"; with the day
  before today, and the year in another year), from the transcript record's
  `timestamp` (`agentChat` entries' `at`; `chatSentAt.ts`, tests in
  `webview-ui/test/chatSentAt.test.ts`), right-aligned under it. A tool line
  shows its time on hover; each run of tool lines sits in one box, one line
  per tool with no bullet (`chatGroups.ts`, tests in `webview-ui/test/chatGroups.test.ts`).
- Page: `webview-ui/src/components/ChatPanel.tsx` (size rules in
  `chatPanelSize.ts`, tests in `webview-ui/test/chatPanelSize.test.ts`),
  shown from `App.tsx`.
- Only the standalone office (`npx pixel-agents`) has it: the panel is not
  shown in VS Code, whose host never answers the message.

### 9. A gear shows background commands still running

Why: an agent that started a long command in the background and ended its
turn looked fully idle (2026-12-23).

- The agent's name tag shows a gear while a command it started in the
  background (a background Bash, or a Monitor) is running, with a count when
  there is more than one. Hover or select the agent to see each command's
  description and how long ago it started. An idle agent with a gear sits at
  its desk, not typing, and goes to the Lounge when its last command ends
  (`belongsAtDesk` in `characters.ts`); in a full office it gets a desk as a
  working agent does.
- Background sub-agents are not counted: they already show as helpers.
- The list comes from the transcript, re-read every 5 s (new lines only). A
  command ends at its completion notice, a TaskStop, or a Monitor's time
  limit. Often none of these comes (the session was closed or restarted), so
  a command counts only while its session's Claude process is alive and was
  started before the command (`~/.claude/sessions/<pid>.json`).
- Limits: a command left running across a /clear is not shown, nor is one a
  sub-agent or teammate started. An agent can still be deleted, or hidden
  after 24 idle hours, while its command runs.

Main code: `server/src/providers/hook/claude/backgroundCommands.ts` (the
provider's optional `HookProvider.backgroundCommands`) and
`server/src/agentBackground.ts`; `server/src/agentActivityResend.ts` replays
the list on connect. Message: `agentBackground`. Tag and hover
lines: `webview-ui/src/office/components/ToolOverlay.tsx`. Tests:
`server/__tests__/backgroundCommands.test.ts`,
`webview-ui/test/loungeRest.test.ts`.

## Files that touch upstream code

When a rebase conflicts, these are the likely places:

- `CLAUDE.md`
- `core/asyncapi.yaml`, `core/src/messages.ts`, `core/src/provider.ts`
- `server/src/agentRuntime.ts`, `server/src/agentActivityResend.ts`,
  `server/src/clientMessageHandler.ts`,
  `server/src/httpServer.ts`,
  `server/src/providers/hook/claude/conversationTitle.ts`,
  `server/src/providers/hook/claude/constants.ts`,
  `server/src/providers/hook/claude/claude.ts`, `server/__tests__/claude.test.ts`,
  `server/src/constants.ts`, `server/src/fileWatcher.ts`,
  `server/src/transcriptParser.ts`
- `webview-ui/src/constants.ts`, `webview-ui/src/index.css`,
  `webview-ui/src/hooks/useExtensionMessages.ts`,
  `webview-ui/src/office/components/ToolOverlay.tsx`,
  `webview-ui/src/office/engine/characters.ts`,
  `webview-ui/src/office/engine/officeState.ts`,
  `webview-ui/src/office/types.ts`, `webview-ui/src/office/sprites/spriteData.ts`, `webview-ui/test/helperFollow.test.ts`,
  `webview-ui/src/office/engine/seatPlacement.ts`,
  `webview-ui/src/office/components/OfficeCanvas.tsx`
- `webview-ui/src/App.tsx`, `webview-ui/src/components/AgentCard.tsx`,
  `webview-ui/src/components/AgentCardBar.tsx`,
  `webview-ui/src/components/AgentCardList.tsx`,
  `webview-ui/src/components/MobileAgentBar.tsx`,
  `webview-ui/src/mobile/MobileShell.tsx`

Files that are ours alone (no upstream counterpart, so they never conflict):
`CUSTOM.md`, `server/src/agentTitlesAndIdle.ts`,
`server/__tests__/agentTitlesAndIdle.test.ts`, `server/__tests__/harnessUserRecords.test.ts`,
`server/__tests__/parkedTranscripts.test.ts`, `server/src/agentChat.ts`,
`server/__tests__/agentChat.test.ts`, `webview-ui/src/components/ChatPanel.tsx`,
`webview-ui/src/components/chatPanelSize.ts`, `webview-ui/test/chatPanelSize.test.ts`,
`webview-ui/src/components/ChatMarkdown.tsx`, `webview-ui/src/components/chatMarkdownParser.ts`,
`webview-ui/test/chatMarkdownParser.test.ts`, `webview-ui/src/components/chatSentAt.ts`,
`webview-ui/test/chatSentAt.test.ts`, `webview-ui/src/components/chatGroups.ts`,
`webview-ui/test/chatGroups.test.ts`,
`webview-ui/src/office/despawn.ts`,
`webview-ui/src/office/sprites/bubble-attention.json`,
`webview-ui/test/loungeRest.test.ts`, `webview-ui/test/despawn.test.ts`.

After `core/asyncapi.yaml` conflicts, regenerate `core/src/messages.ts` rather
than hand-merging it.
