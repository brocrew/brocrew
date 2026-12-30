# Dictation through a plugin

A plugin can turn what a person dictates into text. The app records, the plugin answers with the words, and the person chooses which plugin does it in the menu at the microphone. Any plugin that follows this page is offered; the app knows none of them by name.

## Declare it

- A hook in the manifest: `{ "id": "dictation", "kind": "speech.transcribe", "api": 1, "optional": true, "inputs": ["audio"] }`. The plugin needs a server.
- A text in `ui.texts` with the id `dictation-note`. It stands under your plugin's name in that menu, so the person reads before they choose it where their recordings go and who keeps them. The app cuts it after 200 characters. Without it the plugin isn't offered.
- Add nothing to `requiredFeatures` for this: an app without dictation through plugins can then still install the plugin.
- Say in the plugin's permissions that recordings are sent, and where. An update that changes them asks the person first.

## Answer a recording

The app sends `POST /transcribe` under the plugin's admin path, with the admin token and the JSON body `{ "file": "<path>" }`. Answer in JSON.

- Dictation sends WebM with Opus sound, in a file whose name ends in `.webm`. Only read it; the app deletes it.
- Where the app lets agents transcribe recordings, theirs come the same way, as a copy under the file's own ending, such as `.ogg`, `.m4a` or `.mp4`. If you can't read a kind, say so in your sentence. Your `dictation-note` then has to say that agents' recordings go too.
- While the person still speaks, an app may also ask for the words so far: the same request with a `.wav` file, 16 kHz, 16 bit, one channel, at most 10 seconds of it. An error ends those tries for that recording, so answer one only when you can't go on, and send nothing out for a form you can't read. Say in your `dictation-note` that sound goes out while the person speaks.
- Answer status 200 with `{ "text": "…" }`.
- Otherwise answer an error status with `{ "error": "…" }`: one full sentence to the person, saying what they can do, never empty. The app shows your sentence to the person and cuts it after 300 characters. No codes such as `invalid`.
- When the person cancels, the app closes the request. Stop the work, and any sending.
- Set your own time limit and say in your sentence when it is reached. The plugin host times out after four hours. By default Node's `fetch` waits 300 seconds for a response to begin.
- Up to four recordings can be on their way at once from one running app, across its windows and workspaces. If your engine runs on the person's computer, take them one after another.
- Send the recording only while handling this request, and keep the plugin running whatever goes wrong.

## An engine that runs on the computer

- A plugin is at most 64 MiB packed and 256 MiB unpacked. Download a model or a program that doesn't fit.
- A download starts in the background: a change on your settings page has to be answered within 150 seconds, and the page then reads the progress.
- On a Mac the files of a package arrive without permission to run. Copy your program to your data folder and make it runnable there.
- Run the engine in a process of its own, so that your settings page and Cancel still work while it loads or thinks.
- Keep the answer to your settings page's `read` under 12 KB. A bigger one currently closes the connection for every plugin of the workspace.
- One plugin can do both, hear and speak, with a download for each. While a part isn't downloaded, answer its requests with an error status and a sentence that says where to download it.
- A plugin has one package per system. If your plugin can only do a job on one of them, leave that hook, its note and its permission out of the other package. The app then doesn't offer it there.
- The app may close your plugin at any time. End your engine with it, and let an unfinished download go on from where it stopped.

`plugins/elevenlabs` is a working example.
