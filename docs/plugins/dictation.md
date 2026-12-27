# Dictation through a plugin

A plugin can turn what a person dictates into text. The app records, the plugin answers with the words, and the person chooses which plugin does it in the menu at the microphone. Any plugin that follows this page is offered; the app knows none of them by name.

## Declare it

- A hook in the manifest: `{ "id": "dictation", "kind": "speech.transcribe", "api": 1, "optional": true, "inputs": ["audio"] }`. The plugin needs a server.
- A text in `ui.texts` with the id `dictation-note`. It stands under your plugin's name in that menu, so the person reads before they choose it where their recordings go and who keeps them. The app cuts it after 200 characters. Without it the plugin isn't offered.
- Add nothing to `requiredFeatures` for this: an app without dictation through plugins can then still install the plugin.
- Say in the plugin's permissions that recordings are sent, and where. An update that changes them asks the person first.

## Answer a recording

The app sends `POST /transcribe` under the plugin's admin path, with the admin token and the JSON body `{ "file": "<path>" }`. Answer in JSON.

- The file is WebM with Opus sound, and its name ends in `.webm`. Only read it; the app deletes it.
- Answer status 200 with `{ "text": "…" }`.
- Otherwise answer an error status with `{ "error": "…" }`: one full sentence to the person, saying what they can do, never empty. The app shows your sentence to the person and cuts it after 300 characters. No codes such as `invalid`.
- When the person cancels, the app closes the request. Stop sending the recording.
- The app ends a request after 10 minutes. Give up earlier with your own sentence. By default Node's `fetch` waits 300 seconds for a response to begin.
- Send the recording only while handling this request, and keep the plugin running whatever goes wrong.

`plugins/elevenlabs` is a working example.
