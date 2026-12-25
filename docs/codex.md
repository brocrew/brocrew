# Connecting Codex

BroCrew runs Codex agents with the Codex that comes bundled with it. To run them, give BroCrew an OpenAI API key. That is the supported way.

## Add your key

1. Create an API key in your OpenAI dashboard: <https://platform.openai.com/api-keys>.
2. In BroCrew, open **Settings** in the left rail, then **Providers**.
3. Choose **Codex**, press **+ API key**, paste the key and press **Save and check**. If a connection is listed there already, press **+ Add connection** and choose **API key** instead. BroCrew then asks OpenAI for its list of models with the key, which costs nothing, and tells you whether OpenAI accepted it.

New Codex conversations start on the key. Existing conversations stay on the connection they have. If you replace its key, they use the new one from your next message.

OpenAI bills what your agents use to the account the key belongs to, at its standard API rates. BroCrew never pays for, resells or passes on your usage.

## Where the key lives

BroCrew keeps it in `api-keys.json` in its data folder. The file isn't encrypted: any program running as you can read it. Codex itself keeps the key in memory only.

## What BroCrew does with it

- It hands the key to Codex on your computer, through Codex's own login, and sends it to OpenAI when it checks the key. It sends it nowhere else.
- It never puts the key in a command line, an environment variable, a log, an error or a transcript.
- It never shows the key back to you. The window only knows whether a key is saved, since when, and whether it is in use.

## What it doesn't protect against

Agents run as you, so the commands they run can read your key. Give agents a key you are comfortable with them using. Your OpenAI dashboard shows what it spends.

## If the key stops working

If OpenAI refuses the key, the conversation says so in a line that begins "Key refused." See [API keys](api-keys.md#if-a-key-stops-working).

## Removing it

Open the key's connection under **Providers → Codex** and press **Remove**. New conversations start without it. To stop the key working anywhere, delete it in your OpenAI dashboard too.
