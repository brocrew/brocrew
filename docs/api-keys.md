# API keys

BroCrew runs Claude and Codex agents on API keys you save in it: an Anthropic key for Claude, an OpenAI key for Codex. This page says how to get each key, where to save it, what BroCrew does with it, and what you see if a key stops working.

## Get a key

- **Claude:** create an Anthropic API key at <https://platform.claude.com/settings/keys>.
- **Codex:** create an OpenAI API key at <https://platform.openai.com/api-keys>.

What your agents use is billed to the account the key belongs to, at that provider's standard API rates. BroCrew never pays for, resells or passes on your usage.

## Save it

1. In BroCrew, open **Settings** in the left rail, then **Providers**. If the setup window opens first, choose **Use an API key instead** to reach the same tab.
2. On the **Claude** card, paste your Anthropic key under **API key** and press **Save key**. Do the same on the **Codex** card with your OpenAI key.
3. Press **Check it works**. BroCrew asks the provider for its model list. For Claude, it also sends one short message, which costs a tiny amount; Codex's model-list check costs nothing. BroCrew tells you whether the provider accepted the key.

New conversations start on the key. A conversation that is already running goes on with what it started with until it starts again.

**About Check it works:**
- It runs only when you press it.
- A key restricted to fewer permissions may be refused that one request. The check says so, and that agents may still run on it.
- For Codex, BroCrew first logs its Codex profiles in with the key, and Codex must say it runs on it.
- The answer never contains the key.

## What BroCrew does with your keys

Agents run as you, so the commands they run can read your keys. Give agents a key you are comfortable with them using, and watch what it spends in the provider's dashboard.

**Where BroCrew keeps them:**
- BroCrew keeps the keys you save in one file, `api-keys.json`, in its data folder. It isn't encrypted: any program running as you can read it. On macOS and Linux no other user account can; on Windows it has your user folder's permissions.
- Recovery copies never include it, and a restore leaves it as it is.
- The window is never sent a key. It is told only whether one is saved, since when, and whether it can be used.
- BroCrew itself writes a key into no log, error, event or transcript.
- BroCrew sends a key nowhere but to that provider's own program on your computer, and to the provider when you press **Check it works**.

**How Claude gets its key:** in the environment of the Claude program, each time BroCrew starts it.

**How Codex gets its key:** through Codex's own login, each time BroCrew starts it. Codex keeps it in memory only; nothing is written in the profile's folder.

## If a key stops working

If the provider refuses a saved key (for example, it was revoked), the conversation says so in plain words:

- **Claude:** *"Anthropic refused the API key this conversation was started with, so it cannot continue on it."* It tells you to press **Check it works** under **API key** on the Claude card, to replace the key if it is refused, and then to send the conversation a message: that starts it again and reads the key afresh.
- **Codex:** *"The API key this conversation was started with was refused, so this conversation cannot run on it."* It tells you to check or replace the key on the Codex card, then to start a new conversation, which runs on the key saved then.

An agent that gave work to the refused one is told that a person needs to check or replace the key.

**A key saved by an earlier version** is not carried over. Until you save it again under **API key** on the card, or remove it, that provider's agents don't start and say *"Saved key can't be read, save it again in Settings."*

**If the keys file can't be read,** BroCrew leaves it as it is, and both providers' agents don't start; they say *"Saved key can't be read, save it again in Settings."* They never switch to your sign-in on their own. Saving a key again sets the old file aside under a new name and starts a new one.

## Remove a key

Press **Remove** under **API key** on the card.

- **Claude:** new conversations no longer use the key.
- **Codex:** new conversations no longer use the key.

To stop a key working anywhere, delete it in the provider's dashboard too.
