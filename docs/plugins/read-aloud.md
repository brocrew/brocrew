# Reading aloud through a plugin

A plugin can speak for the app: it reads an answer to the person who presses **Read aloud**, and it is where agents' own speaking goes. The person chooses who speaks in a conversation, with the arrow beside **Read aloud**, and the app knows no plugin by name, no voice and no price.

## Declare it

- A hook in the manifest: `{ "id": "read-aloud", "kind": "speech.speak", "api": 1, "optional": true, "inputs": [] }`. The plugin needs a server. Leave `inputs` empty: older apps refuse a plugin whose list has a word they don't know.
- A text in `ui.texts` with the id `read-aloud-note`, saying which text goes where and what costs money, before the person chooses your plugin. The app cuts it after 200 characters. Without it the plugin isn't offered.
- **When somebody else is chosen, agents get none of your plugin's tools.** Keep a plugin with this hook to speaking: other tools in it would go too.

## Say whether you're in use

`GET /speak` under the plugin's admin path answers `{ "used": true }` when agents already speak through you, so the app keeps you chosen. That counts only for a plugin that was installed when the computer first had the choice; one installed later counts once the person chooses it.

## Read a text

The app sends `POST /speak` with the JSON body `{ "file": "<path>", "agent": { "slug": "…", "name": "…" } }`. The file is UTF-8 text with code and tables already taken out. Read it only.

- Answer with one JSON object per line, for as long as the reading takes: `{ "state": "waiting" }` only if another speech request is ahead of this one, `{ "state": "playing" }`, then `{ "state": "played" }`, or `{ "error": "…" }`, a short message to the person.
- If you can't begin at all, answer an error status with `{ "error": "…" }`.
- The app cuts an error after 300 characters. `GET /speak` has to answer within three seconds, or it counts as not known. A reading can take up to four hours.
- If you speak in several parts and one fails after the first was heard, say so in the error. Otherwise the person or the agent thinks nothing was played.
- Try what your engine does with brackets and other signs in plain text. Some engines take them as instructions and leave the words out, while everything reports success.
- An engine that runs on the computer: see `dictation.md`.
- The app closes the request to stop. Stop the sound, or drop the reading while it waits, and make nothing further.
- Play the sound yourself, one thing at a time, in the same line as your agents' speech.
- A text by an agent that has no voice in your plugin must be read in the computer's own voice, and nothing of it may go to a service. While nobody has chosen who speaks, the app hands you its texts this way, and its promise to the person rests on you keeping to this.

`plugins/elevenlabs` is a working example.
