# Try Cobble

Two films show it: [a first cut](docs/demo/first-cut.mp4) and [four variations](docs/demo/four-variations.mp4). Both are the real app, with a real agent, in real time, without sound.

## Set up

Paste the prompt in [SETUP.md](SETUP.md) into your own Claude Code or Codex. It takes about two minutes. In a copy you already have, it is:

```sh
pnpm install
pnpm cobble --background
```

Open the address it prints, in Chrome. Three steps turn green by themselves: your agent, the skill, your footage. Press **Open the sample shoot** if you have no footage ready. No key is needed. Your own footage is transcribed on your computer, and the first time that downloads a speech model of about 1.6 GB.

## A first cut

Start a new Claude Code window and say:

> Make the first cut.

Watch it work: a cursor goes to what it is changing, clips slide to their new places, and the line at the bottom right says what it is doing. Keep editing by hand if you like; it does not get in the way. The **Show** box beside that line turns the animation off.

## Four variations

> Make four variations: a question hook, a bold-claim hook, faster pace, and bigger captions.

The Variations page opens with one card for each, looping its first three seconds. Each card says in one line what differs. **Play it all** puts that version in the editor. **Make main** makes it the main cut. **Export selected** saves one MP4 for each ticked card, such as `sample-shoot-v2-question-hook.mp4`. Your main cut does not change.

## Tomorrow

`pnpm cobble --background` again, then the same address. Your projects are on the first page, with their variations. They live in that Chrome profile on this computer.

## Motion and looking at exports

When the agent exports, it can look at the files themselves with `read_export_frames`.

Ask:

> Add a counting number where I say 23 users.

The agent places the counting-number template with `to: 23` and `label: users`, starting on the word. It counts up in white with a soft shadow, above the speaker's face. The agent should look at three frames of it before it tells you it is done. It is on the top lane of the timeline: drag it to move, drag an edge to trim, press × to delete. One undo removes it. It is saved with the project and shows in the preview and in exports.

There are six templates: title card, lower third, counting number, key phrase, building list, call-out. The agent can also write its own animation as code when you ask for motion no template covers. That code runs in a sandbox: it gets only its parameters, the time and the frame size; it cannot reach the network, storage or the editor; its clock and randomness are fixed; and it is stopped if a frame takes more than 400 ms. Only its pixels come back. If an overlay fails, its bar on the timeline turns red and says why, it draws nothing, and playback and export go on.

## Phone link

Off by default: no server, no port. To send clips from a phone on the same Wi-Fi, start it with `COBBLE_PHONE_LINK=1 COBBLE_EDITOR_ORIGIN=http://localhost:5173 pnpm --filter @openreel/phone-link start`, and in the editor's browser console run `localStorage.setItem("cobble-phone-link", "1")`, then reload. **File → Import from phone (experimental)** shows a QR code. The first phone that opens it is the only one let in. Received files wait in a list until you press **Add to project**.

## Ten follow-ups

| Ask | What should happen |
| --- | --- |
| Use the last full take of the battery line. | That attempt becomes the chosen one. The story order stays. |
| The opening line should be the camera screen, not the price. | Only the order of those lines changes, because you asked. |
| Cut the um at the start of the lens line. | That word goes, on a word boundary. The breath stays. |
| Don't drop the tripod line. | It stays, and the reply says so if it had been the only take. |
| Captions, two words at a time. | Bold white captions, never across a sentence end. |
| Put the street clip over "busy road". | It looks at frames first. If the clip is the wrong scene, it leaves the line empty. |
| Make the whole thing 1.1x. | Speed changes. One undo puts it back. |
| Undo that. | The last agent edit reverts. A take you picked by hand does not. |
| Play from the microphone line to the grip line. | That range plays in the preview. |
| Export. | The export dialog opens. The file is not saved until you confirm. |
