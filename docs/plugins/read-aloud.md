# Reading aloud through a plugin

A plugin can speak for the app: it reads an answer to the person who presses **Read aloud**, and it is where agents' own speaking goes. The person chooses who speaks in **Settings → General**, and the app knows no plugin by name, no voice and no price.

## Declare it

- A hook in the manifest: `{ "id": "read-aloud", "kind": "speech.speak", "api": 1, "optional": true, "inputs": [] }`. The plugin needs a server. Leave `inputs` empty: older apps refuse a plugin whose list has a word they don't know.
- A text in `ui.texts` with the id `read-aloud-note`, saying which text goes where and what costs money, before the person chooses your plugin.
- **When somebody else is chosen, agents get none of your plugin's tools.** Keep a plugin with this hook to speaking: other tools in it would go too.

## Say whether you're in use

`GET /speak` under the plugin's admin path answers `{ "used": true }` when agents already speak through you, so the app keeps you chosen. It asks once.

## Read a text

The app sends `POST /speak` with the JSON body `{ "file": "<path>", "agent": { "slug": "…", "name": "…" } }`. The file is UTF-8 text with code and tables already taken out. Read it only.

- Answer with one JSON object per line, for as long as the reading takes: `{ "state": "waiting" }` only if another speech request is ahead of this one, `{ "state": "playing" }`, then `{ "state": "played" }`, or `{ "error": "…" }`, a short message to the person.
- If you can't begin at all, answer an error status with `{ "error": "…" }`.
- The app closes the request to stop. Stop the sound, or drop the reading while it waits, and make nothing further.
- Play the sound yourself, one thing at a time, in the same line as your agents' speech.
- An agent without a voice is read with the computer's own voice.

`plugins/elevenlabs` is a working example.
