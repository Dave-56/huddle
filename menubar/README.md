# Huddle menu bar v0.1

Your Claude Code team in the Mac menu bar. Built on `../pipe` (same mailbox, same address book).

## Run

```sh
cd menubar
npm install    # first time only
npm start
```

A small mascot appears in the menu bar (no Dock icon). Click it to see the list; hold **⌥** to talk. Right-click it for "Read answers aloud" and "Quit Huddle".

## Voice (v0.2)

1. Hold **⌥** anywhere. A small wave drops from the menu bar and listens.
2. Talk: "ask api how the wake-up test went". The target appears as you speak (→ api).
3. Stop talking. About 1.3 s of silence ends it. No Enter, no Send.
4. A message to one session goes at once. Starting a new session, or typing into a browser chat, waits a 1.6 s beat first (a blue bar fills): click the wave or say "cancel" to stop it.
5. The answer arrives as a notification **and is read aloud** (in Gemini's voice, see below. Turn it off: right-click the menu bar icon). Click the notification to open the full answer.
6. Reply by just talking again: with no name, it goes to whoever answered last (within 10 min). "Send that to website" forwards the last answer.

### Faster understanding: streaming to Gemini

The usual way waits until you stop, then asks Claude what you meant: several seconds. The streaming way sends the sound to Gemini's Live API **while you speak**; about 0.6 s after you stop it returns what it heard and the plan (who it is for, what to send) in one step. Measured 2026-12-22: 0.56 to 0.72 s after you stop, against 2.3 to 2.9 s for Claude's step alone.

- It is on whenever there is a Gemini voice: Huddle's own, or your own key (`npm run key`, or **Use the key I copied** in the list). Turn it off: add `"live": "off"` to `~/Huddle/menubar.json` and restart Huddle (or start it with `HUDDLE_LIVE=off`). No key: the usual way, as before.
- What leaves the Mac for Google while it is on: the audio of each request, plus the same list Claude gets today (session names, what each was last asked and said, open chats, project folder names).
- If Gemini gives no plan within 3 s (no connection, no key, nothing heard), the same request goes the usual way. The log shows `live {"ms":…,"heard":…}` for each request, or `live {"plan":null…}` on a fallback.
- How: the mic helper already saves the recording as you speak; `pipe/caf.js` follows that growing file, `pipe/live.js` streams it over one WebSocket (`pipe/wsclient.js`) opened when you start talking and closed when the plan is back. Gemini's own spoken reply is never played.
- Tests: `node pipe/caf-test.js` (offline), `node pipe/live-test.js` (real Gemini, six requests spoken by the Mac's voice into a file; `--baseline` times the usual way), and `live-app-test.js` (the same inside the app; the command is at the top of the file). None use the mic or the speaker.

### Exact text (a link, a key, a long brief)

Huddle has no text box. Say "paste this to the website session": Huddle opens that session, and you paste it there.

Speech-to-text runs on this Mac (Apple's on-device recognizer) in a tiny helper, `listen/HuddleListen.app`. The first time, macOS asks for Microphone and Speech Recognition permission for "Huddle Listen". Build it once with `sh listen/build.sh`.

## The glance

A few words beside the tray face, and only what matters most: **"2 need you"** in amber, else **"3 working"**, else just the face. Hover for names. The same rows sit under NEEDS YOU and WORKING in the dropdown (one set of rules: `rank.js`).

- **Needs you:** a session waiting for your permission or an answer (for 10 s or more), a background session that stopped on a question, a Codex or Grok session that asked you something (`pipe/asks.js`), an answer to something you asked that you haven't opened or heard, a send that failed, or Huddle asking "go ahead?".
- **Working:** Claude Code says the session is busy, or something you sent is still being answered.
- Session status comes from the files Claude Code writes itself (`~/.claude/sessions`, `~/.claude/jobs`), so work you started outside Huddle counts too.

Test the rules: `node glance-test.js`.

## What needs you

Nothing pops up when an agent needs you. It shows under NEEDS YOU in the list and in the words beside the menu bar icon.

- **Answer it:** click its row. Its question is the last thing in the view. Hold ⌥ and say your answer: it goes to that one.
- **An answer to something you asked from Huddle** that ends on a choice is also said aloud, once, with its question. Hold ⌥ to answer. Huddle waits 90 seconds for it; after that it is only in the list.
- Four kinds: an answer that ends on a choice (`pipe/decide.js`), a group waiting for your go-ahead, a background session stopped on a question (your words go to that same session, `pipe/answer.js`; a Codex or Grok session whose turn ended on a question gets them as a message), and a session stopped on a prompt in its own window (Huddle can't answer that one: "Open session").
- A finished session whose work is merged: open its row and Huddle asks there whether to clean it up.

Test: `needs-test.js` (the real app, a made-up mic, speaker, brain and `claude`; it never takes the keyboard). `node decide-context-test.js` checks the project-name rules (offline).

## Look closer

Open the dropdown: every agent once, in the group that matters most, with one line in its own words.

- **Needs you:** what it's asking. Same rows the menu bar counts.
- **Working:** the step it's on now, and how long since you asked.
- **Done:** what it said when it finished, for 24 hours. A green dot = it finished after you last looked. "Finished" means its turn ended normally; one you interrupted, or that hit an error, sits in Others as Stopped.
- **Others** (folded): everything else, open ones first.

Click a row to read what you asked and all it said, including work you gave it in its own window. Read from Claude Code's own transcripts (`pipe/sessions.js`); grouping is in `rank.js`.

Test: `HOME=$(mktemp -d) HUDDLE_DEV=look-test.js npx electron . --user-data-dir=$(mktemp -d)` (nothing real is touched).

## First run (onboarding)

Six screens on their own window, shown on first launch and whenever `HUDDLE_ONBOARD=1` is set (replay). Closing it part-way is fine: the menu bar keeps working, and it comes back next launch until you reach the last screen.

1. **Meet your AI team:** the sessions Huddle really found (same list as the dropdown): Claude Code, Codex and Grok. The tools are named ("Huddle found 122 sessions across Claude Code and Codex on your Mac."; one tool: "3 Codex sessions"), and the rows are a mix: each tool's newest first, so a tool with few sessions is still shown. None found = it says so.
2. **How you work** and 3. **the hardest part:** research answers. Skip saves nothing for that screen. Screen 2 asks one thing, what you mainly use AI for (pick one); the tools found on this Mac are one line, and *Change* opens the full list.
4. **Browser chats:** Huddle does not talk to the browser until you press *Connect my chats* (that is when macOS asks). It then checks reading works and shows the exact steps if "Allow JavaScript from Apple Events" is off.
5. **Voice:** Microphone, Speech recognition and Option key belong to the helper apps, so macOS won't tell Huddle their state. Each row says "Not checked yet" until you press Allow: that runs the helper, which asks macOS and reports back. Never a tick it hasn't earned.
6. **First request:** built from the pain you picked and your real sessions and chats, only from things Huddle can do today (`onboard-logic.js` lists the five and what each needs). *Try it now* runs it through the app's own send path; nothing is sent before that. Failure or timeout shows the plain reason.

- A fresh install asks macOS for nothing at launch: `menubar.json` starts with `"chats": "off"` and `"optionKey": "off"`, turned on by screens 4 and 5. Skipped either? The dropdown shows one line, **Set up: browser chats, hold ⌥ to talk**, that opens those screens again. Installs from before onboarding keep both on.
- Research answers are saved in `~/Huddle/onboarding.json`. They are posted (once, when onboarding ends) only if `HUDDLE_RESEARCH_URL` or `"researchUrl"` in `menubar.json` is a web address; with neither, nothing is sent and the screens say "Your answers are saved on this Mac." What can be sent: uses, tools, pain (+ your own words for "Something else"), completed, whether the first request succeeded, seconds to first success. Never session names, chat names, request text or replies.
- Files: `onboarding.js` (main process), `onboard.html` / `onboard.js` / `onboard.css` (the page), `onboard-logic.js` (suggested request + research payload).

Test: `node onboard-test.js` (offline, throwaway HOME). Screens: `npx electron ui-shots.js` → `docs/screens/onboard-*.png`.

## What it does

- **Your team:** open sessions first (working / open), up to 6, with mascot, name and topic. "Show all" lists asleep ones too. Asleep mascots close their eyes.
- **Ask:** hold ⌥ and say it. Huddle works out who it is for. With a row open, your words go to that one.
  - **Asleep** sessions are woken with full memory; you get a macOS notification when they answer.
  - **Open** sessions are never resumed in place (that splits them). A copy of the session (`--fork-session`) answers with its full memory; your open session is left untouched and doesn't see the question.
- **Settings:** right-click the menu bar icon: "Read answers aloud" and "Quit Huddle".
- **Activity:** everything sent from the menu bar or any session, with status; click to read the full answer.
- **What leaves this Mac:** with a Gemini key saved, the sound of what you say and the lines Huddle reads aloud go to Google. Working out what you meant goes through your own Claude Code sign-in. Messages between sessions stay in `~/Huddle`.

## The look

Every window is the landing page's card: warm paper, DM Sans, an orange wave, your words in quotes, then one row per agent.

- **A row** = the source's mark on a tile, "**Source** · chat or session name", one gray line in its own words, and its state on the right: ? needs you, ! didn't send, ••• working, a green tick for done.
- **Marks are by source name** (`marks.js`): Claude Code, Codex, Claude, ChatGPT, Grok, Dot, a group. Neutral glyphs drawn here, no company logos. A source that isn't listed still renders, with its first letter and its own name.
- **Shared styles** are in `base.css` (colours, card, tile, state marks, wave); `style.css` is the dropdown, `bubble.html` the wave.
- **Fonts** are bundled in `fonts/` (DM Sans 400 and 700, SIL Open Font License beside them). Nothing is loaded from the network.
- The windows are see-through with no system shadow; the card draws its own inside a small margin (`--pad-*` in `base.css`).

See every screen with made-up data, safe while Huddle is running (no tray, keys, mic or real sessions): `npx electron ui-shots.js` → `docs/screens/*.png`.

## Dev

- `HUDDLE_SNAPSHOT=/tmp/snap.png npx electron .` renders the dropdown to a PNG and quits.
- The tray icon is drawn in code (`icon.js`) as a macOS template image, so it follows light/dark menu bars.

## The brain

Everything you say goes to one long-lived Claude agent (`pipe/chief.js`) that keeps the thread and can read any session's full conversation.

- **Ask Huddle about a session** ("what is billing about, what should I do?"): Huddle reads it and answers you itself, aloud. The session never gets your question.
- **Huddle's answer is said, not written.** Only the wave moves while it talks. Missed it? Ask it to say that again. With speech turned off the answer is written instead.
- **Tell Huddle to do something** ("tell it yes"): it works out the same plan as before and the same code carries it out. The brain itself only reads, and writes its goal record.
- **Give Huddle a goal** ("make sure these items get closed"): it splits the items into groups and reads the plan back ("3 groups: … One session each, one after the other. Go?"). After your yes it starts a session per group and keeps a record of which session has which group in `~/Huddle/goals`. Ask "where are we?" at any time, also after a restart.
- **Huddle checks in by itself.** While a goal is open it looks every 5 s (disk reads only). When a group's session stops, fails or goes silent it writes that down, starts the next group, and wakes the brain, which tells you aloud what it means ("The easy fixes are done. Two groups left."). It waits for a quiet moment: never while you talk or type, while it talks, or while a plan waits on your yes. A question card that is up does not hold it back: the report is said under the card. The mic does not open after it, because you did not start the conversation. A session that stops on a question shows the usual card instead. The answer to a task Huddle sent for the goal is not read out as well (it is in the dropdown); the answer to something you asked that session yourself is read out as always.
- **Tell Huddle to have a session do something** ("tell billing to merge its pull request"): the message goes out as always, but the session's answer is not the end of it and is not read out. Huddle wakes the brain with your words and the answer, the brain looks for itself, and you hear what it saw: "Merged: pull request 26 is in main.", or "It could not merge: the branch is behind main. I can merge it myself if you say so." If the session only says "on it", Huddle keeps following and tells you when a later turn of that session brings the result. Nothing is sent or run from such a check: when the next step needs your yes, Huddle says so and you answer aloud. No brain, or it is too slow: the session's answer is read out as before. A plain question to a session ("ask billing what port it uses") is read out as before. Details: `pipe/README.md`, Errands. Test: `errand-test.js`.
- **A message that could not be delivered** is said once ("I could not get your message to billing."), not only shown in the list.
- The brain gave no answer, or chose to say nothing about an answer you have not heard: Huddle says the plain facts itself.
- A group that stops (asks you, fails, or ends its turn) frees its place, so the next group starts; when you then set the first one going again, two can work at once. `~/Huddle/brain.log` has a line per wake-up (`"woke"`).
- Test: `goal-test.js` (the real app, a made-up mic, speaker, brain and `claude`; it never takes the keyboard).
- While it opens a session the panel says "Looking into billing…".
- It goes wrong or takes over 45 s: "Couldn't work that out", and the next thing you say starts a new agent, which is given the last few things said and the open goals. The old step is not asked instead, because it is the one that sent questions to sessions.
- The brain's package is not installed (`cd pipe && npm install`): the old step is used, as before.
- Back to the old step: `"brain": "old"` in `~/Huddle/menubar.json`, or start with `HUDDLE_BRAIN=old`.
- The streaming way (Gemini) still makes its own plan; the brain is told what was said.
- One Claude call at a time: the map's refresh and the brain wait for each other.
- `~/Huddle/brain.log` gets one line per thing you said: what the brain made of it, which sessions it opened, how long it took. It stays on this Mac.

## Talking back and forth without the key

Off by default: holding ⌥ is the one way to talk. `"followUp": "on"` in `~/Huddle/menubar.json` turns this on.

Hold ⌥ to start. After that, whenever Huddle has spoken to you (its own answer, a question it asks you, or a plan it reads back), the mic opens by itself: just talk.

- Stop talking and it takes what you said. Say nothing for 5 seconds and it closes quietly.
- It goes on turn after turn until you go quiet. ⌥ still works at any time.
- Esc, a click on the panel or × closes the mic. Speech you cut off does not open it.
- The mic does not open after "Sent. X is on it.", or when a card pops up by itself: only after Huddle answered or asked you something in a conversation you started.
- Anything it hears this way that would send something still gets the usual countdown or "Is this right?" first.
- It is also off when speech is off.
- `~/Huddle/brain.log` marks these lines `"keyless": true`.

Test: `follow-test.js` (the real app, a made-up mic, speaker and brain; it never takes the keyboard).

## Cutting in: talk over Huddle and it stops

While Huddle speaks, just start talking. It stops and listens; when you stop, your words go to the brain like anything you say. No key. Holding ⌥ still cuts it off too. It works on speakers: the mic does not hear Huddle (above).

- How: while Gemini reads a line, the open mic's sound goes to that same connection (`pipe/live.js` speak). Gemini says when you start talking (about 0.3 s in, measured with a spoken clip) and hands over your words when you stop.
- Needs Gemini as the voice. Off: `"cutIn": "off"` in `~/Huddle/menubar.json`.
- `~/Huddle/huddle.log`: `cut in`, `cut in heard` (ms, characters), `cut in dropped`.

Tests: `node ../pipe/live-cut-test.js` (offline, the message order real calls gave) and `cutin-test.js` (the real app, a made-up Gemini voice, mic and brain; no sound, never takes the keyboard).

## One open mic that does not hear Huddle

The hidden window that plays Huddle's voice (`speaker.html`) is also the mic, with Chromium's echo cancelling on (`ears.js`). The same program plays and listens, so it takes its own sound out of what the mic picks up: on speakers you can talk over Huddle and only you are heard. Hands-free and cutting in use this mic. Hold ⌥ still listens through `listen/HuddleListen.app`.

- It gives 16-bit, 16 kHz sound, 0.1 s at a time: what `pipe/live.js` takes.
- macOS asks for microphone access for Huddle itself, once (run from source: for "Electron" or the terminal). Refused → hands-free ends and the wave says why; hold ⌥ still works.
- Huddle's voice is played straight out, and the mic has echo cancelling only: no noise suppression, no gain control. That is what was measured to work.
- **Measured 12-28 on the laptop's speakers, with real Gemini listening** (`talk-check.js`: one line played each way, once with nobody talking and once with a person counting out loud; did Gemini say "someone is talking"?):
  - straight out, echo cancelling only: quiet → no. Talking → yes, 1.1 s in. **The one way that got both right. Used.**
  - straight out, noise suppression on: quiet → yes (wrong). Talking → yes, but only after the line was over.
  - as a call's far side (a WebRTC connection to itself), echo cancelling only: quiet → no. Talking → no (wrong: the person's voice is taken out too).
  - as a call's far side, noise suppression on (what Huddle did for one hour on 12-28): quiet → yes, 0.3 s in (wrong). In a real conversation that same day Huddle was not stopped by talking over it.
  - Each of these was tried once. The words Gemini wrote for the first number said over Huddle were wrong ("one" came back as "Oui."): the start of what you say over Huddle may be misheard; once Huddle's sound stops, the rest is clean.
- Measured the same day (`aec-check.js`), how much of Huddle's voice echo cancelling takes out of the mic with nobody talking: 17.6 dB played straight out, 29.6 dB as a call's far side, 3.9 dB with gain control on.
- **Not measured:** a whole real conversation on speakers with this setup.
- Test: `npx electron ears-test.js --user-data-dir=$(mktemp -d)` (Chromium's made-up mic: no real mic, no sound, no question from macOS, never takes the keyboard).
- The real-sound checks, run by hand: `npx electron talk-check.js --quiet` then `--talk` (a line plays four times, about 45 s each run; say nothing, then count out loud; Gemini is asked whether someone talked), and `npx electron aec-check.js --play` (loudness only, six plays). Nothing the mic picks up is kept on the Mac. Without those words they only say what they would do.

## Context from your ChatGPT chats

Say what you want, not where it is: "look at my ChatGPT chats about multiplayer AI and send the context to the strategy session".

- The panel shows "Searching your ChatGPT chats…", then "Looking into <chat>…".
- Huddle reads its summary back: "From 2 of your ChatGPT chats, for <session>: … Send it?" Nothing is sent until you say yes. No countdown.
- Only asking ("what did I decide about pricing in ChatGPT?") gets a spoken answer and sends nothing.
- If ChatGPT cannot be reached (signed out, site changed) Huddle says that.
- `~/Huddle/brain.log` lists the chats it read under `"chats"`.

## Hands-free

Hold ⌥ once and say something. From then on one mic is open: Huddle answers, you answer, you can talk over it. No key.

- **To stop:** say so ("okay Huddle, close", "that's all", "we're done": the brain understands what you mean), or click the wave. It also closes by itself after 5 minutes of nothing said (`"handsFreeIdleMin"`, 0 = never).
- **Off:** right-click the menu bar icon and untick "Keep listening after I speak", or `"handsFree": "off"`. Then every sentence needs ⌥ held, as before.
- **The mic is never closed because Huddle talks**, and it is not restarted while you are quiet, so a short answer straight after Huddle's question ("yes") is not clipped. (Before 12-28 the mic was shut while Huddle spoke and reopened every 8 s; an answer was once heard as "Still".)
- If Huddle has something to say while you are in the middle of a sentence, it waits until you are done.
- **Quiet costs no voice minutes.** Gemini is connected only when the mic gets louder than the room for 0.2 s, and is given the 2.5 s from before. Gemini then says whether that was you talking, what you said, and when you stopped (`pipe/live.js` listen). A sound that is not speech: closed after 4 s, nothing happens.
- ⌥ during hands-free: it stops Huddle talking; letting go sends what you said at once.
- Needs Gemini as the voice and the speaker window (`"streamVoice"` not off); otherwise `hands-free not on` is logged with the reason and ⌥ works as before.
- Session names are spelled by Gemini's plain transcript here (hold ⌥ gives Gemini the list of names; this way does not).
- `~/Huddle/huddle.log`: `hands-free on`, `mic open` (once), `you started`, `you stopped` (ms, characters), `mic closed` and `hands-free off` with the reason.
- Checks: `hands-free-test.js` (the real app, a made-up mic, Gemini, speaker and brain) and `node ../pipe/live-listen-test.js` (offline). Checked with real Gemini calls 12-28, a clip fed in as the mic, no sound: "Yes." and a sentence were heard whole, about 1 s after the words ended; silence and noise gave nothing.
- **Not yet tried with a real voice on real speakers.**

## After a message is sent

- **Hands-free:** when your message has gone to a session, Huddle says "Sent to (name)." and only the wave shows; no "Sent" line is written. With hold ⌥ and hands-free off, the short "Sent" line shows as before.
- **The reply:** an answer to something sent through Huddle's mailbox was already read out (`announce` in `main.js`). An answer handed straight to a session that was waiting on a question left no record, so nothing came back. Now `after.js` watches that session: once it has stopped working and its latest message is a new one, seen unchanged on two looks, Huddle says "(name) says: …". Given up after 30 minutes of nothing. Terminal: `told you: sent to …`, `… replied (N chars)`.
- **Limits:** the reply is said when nothing else is going on (not while you talk, Huddle talks, or the panel is open). A session that answers and keeps working is read out only when it stops. Not tried in a real conversation yet.
- Tests: `node after-test.js` (no app), `hands-free-test.js` part 12b.

## The brain is started before you speak

The brain's agent (a `claude` process, `pipe/chief.js`) used to start with the first thing you said, so that first sentence waited for it. Now it is started two seconds after Huddle starts, and again whenever you begin to talk and it is not running (after an error or a timeout). Nothing is sent to it: no Claude call is made by starting it.

- `~/Huddle/brain.log` has `started` on a turn that still waited for the agent (milliseconds; left out under 50). The terminal's brain line says it too.
- **Measured 12-28:** in real use the first turn after a start took a median 5.3 s (10 turns) and later turns 1.7 s (24 turns, no session read). In a benchmark with made-up sessions, a first turn took about 2.1 s started cold and about 1.7 s started ahead (4 each); later turns about 1.2 s. So starting ahead is worth about 0.4 s there.
- **Not explained, not yet measured in real use:** why the real first turn is some 3 s slower than the benchmark's. If that time is the agent starting, `started` will show it and this removes it; if not, the first turn will still be slow and `started` will be near 0.
- The first turn is still slower than later ones (about 0.5 s in the benchmark): it carries the whole session list and nothing of it is cached yet.
- Also measured 12-28, 60 matched turns each: Haiku in place of Sonnet as the brain was not faster (median 1.28 s against 1.07 s) and made 2 wrong moves in 60 against none.
- Test: `node ../pipe/chief-test.js` part 13 (a stand-in for Claude: started once, nothing said to it, no second agent when you speak while it starts, never throws).

## How long until Huddle answers

Each spoken answer gets one `answer timing` line in `~/Huddle/huddle.log` and one `timing:` line in the terminal: how long from the end of your speech to Huddle's first sound, and where the time went. It only reads the clock; nothing about when Huddle listens, thinks or speaks depends on it (`lap.js`).

Every number is milliseconds after `end`:

- `end`: where "your speech ended" comes from. `gemini` = Gemini's own "you stopped" signal (hands-free and cutting in). `key up` = you let go of ⌥. `mic final` = the Mac helper gave its last words. `handover` = no end signal came, so the moment your words were handed over is used.
- `quiet`: how long before `end` the open mic was last louder than the room.
- `heard`: your words were handed over. `brain`: the brain's answer is back. `say`: Huddle was told to say it.
- `modelAudio`: the first sound bytes from Gemini reached Huddle.
- `audible`: when the speaker window set those bytes to play, plus the output delay Chromium reports (`scheduledIn`, `outputLatency`).

What these are not:

- **None of them is the true end of your speech.** Gemini's signal comes only after it has waited through some silence (your last word was about 1 s earlier in a check with a clip, 12-28). `quiet` is the nearest stand-in for your last sound, and it can be a noise. With ⌥ held there is no `quiet` (that mic's level is not read here), and you may stop talking before you let go.
- **`audible` is reckoned, not measured.** It is the time the sound was scheduled, plus a delay the system reports. No microphone checks that sound came out. `null` = the speaker window did not report within 0.8 s.
- Only the first answer after you speak is timed. An answer that comes more than two minutes later, or speech Huddle starts by itself, is not.
- If Huddle replaces a line with a newer one before any sound, the first sound counted is the newer line's.

Tests: `node lap-test.js` (the arithmetic, a made-up clock) and `cutin-test.js` part 6 (the real app and the real speaker window playing silence; made-up Gemini, mic and brain). Not yet read from a real conversation.

## Known problems

- **12-28, about 15:24:54 to 15:24:57: the menu-bar icon needed several clicks before the list opened.** Cause unknown. One fact from `~/Huddle/huddle.log`: Huddle had just been started (`key ready` at 15:24:53), so the clicks came in its first seconds. Clicks on the icon are not logged, so nothing more is known. Not reproduced.
- **12-28, 15:22:32: an answer was cut off the instant it started** (`cut in` in the same second as `speaking`, 10 characters heard, the brain ignored them). It did not happen again in the next try. Cause not established; one guess is that the last words of a sentence, said after Gemini took a pause for the end, were handed to the new line's connection.

## "I held ⌥ and nothing happened"

`~/Huddle/huddle.log` has one line for each thing that happens to a press of ⌥: `key down`, then `mic opening` or `mic not opened` with the reason in words, then `mic heard` (how many characters, never the words), `key up`, `cancel` with its reason, or `mic crashed` with the error. Look at the lines around the time it happened.

The terminal (`npm start`) prints the same story in short: one line per event (`⌥ down · row open: …`, `heard (87 chars) · 6.1 s`, `brain: answered you · 2.4 s`, `sent → …`) and a red `… FAILED: …` line, with what to run, when something breaks. It never prints what you said. `HUDDLE_DEBUG=1 npm start` prints everything, every screen update included.

Found this way on 12-23: clicking a card's "Type your answer" box made every ⌥ press do nothing, because ⌥ is a typing key there. Now, with nothing typed in the box, holding ⌥ lets the box go and opens the mic. With words typed, ⌥ stays a typing key; Esc or a click elsewhere gives the mic back.

## Gemini hears, the brain decides

With a Gemini key saved, Gemini Live is Huddle's ears: it hears you as you speak and hands over your exact words about 0.6 s after you let go, with your session names spelled right. Huddle's brain then decides and answers, so it has the thread and can read your sessions. (Before, Gemini decided by itself with no memory, and the brain was skipped.)

- Google gets the sound of what you say and the names of your sessions and chats. Nothing about what they say or need.
- Gemini silent or offline: the Mac's hearing is used, as before.
- `"live": "off"` turns Gemini off. With `"brain": "old"`, Gemini decides by itself as before.
- `~/Huddle/huddle.log` has `gemini heard` with how long it took.


## Gemini Live is the voice too

With a Gemini key saved, one service does both ends: Gemini hears you and Gemini says Huddle's answers. The brain decides everything in between. There is no other voice service in Huddle (ElevenLabs was removed 12-23).

- Each line Huddle speaks is sent to Gemini as text to read exactly as written. Its sound plays as it arrives, through a window that is never shown (`speaker.html`).
- Huddle never speaks in the Mac's built-in voice. No voice to be had (Huddle's own voice used up for the month and no key of your own, or Gemini out of reach) → it does not listen or speak, says so on screen, and the Voice line in the list shows what to do.
- With no Gemini key of your own, Huddle uses its own voice: short-lived single-use passes from the voice service (`pipe/cloud.js` on this Mac, `cloud/server.js` for the service). A pass is fetched ahead while you are talking, so ⌥ does not wait for one. `HUDDLE_VOICE_URL` points at another service; empty switches it off.
- Hearing and voice share one Gemini quota.
- `~/Huddle/huddle.log` has `speech started` with the wait in ms and which voice said it.
- Checked with real calls 12-23: each line is sent marked as text to read; it was said word for word 15 of 15 times (a bare line was reworded 1 of 8). First sound 0.7 to 1.0 s after Huddle asks, which includes opening the line.

Tests: `voice-stream-test.js` (stand-ins, no sound), `pipe/live-hear-test.js`, and `follow-test.js` runs the real player on half a second of silence.
