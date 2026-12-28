# Installing BroCrew on the Mac

The Mac download is signed. It is also notarized by Apple. These steps install the app and set up your API keys.

## Before you install

- **A Mac with Apple silicon** (M1 or later). Intel Macs are not supported.
- **macOS 15 (Sequoia) or later.** The steps below are for these versions.
- **Claude Code, to use Claude agents.** Install Claude Code first, from Anthropic: <https://code.claude.com/docs/en/setup>. Or let BroCrew install it when you add your key. BroCrew does not include it: it runs the Claude Code installed on your Mac. Codex comes with BroCrew.
- **An API key for each agent you want to use:**
  - Claude: an Anthropic API key, from <https://platform.claude.com/settings/keys>.
  - Codex: an OpenAI API key, from <https://platform.openai.com/api-keys>.

  What the agents do is billed to the account the key belongs to. See [API keys](api-keys.md).

## Install

1. Download `BroCrew-….dmg` from the latest release on the repository's **Releases** page.
2. Open it, and drag **BroCrew** into the **Applications** folder.
3. Open **BroCrew** from Applications. If macOS asks whether you want to open an app downloaded from the internet, choose **Open**.

## Add your API keys

1. In BroCrew, open **Settings** in the left rail, then **Providers**.
2. Choose **Claude**. If it says Claude Code isn't installed, press **Install Claude Code** first. Then press **+ API key**, paste your Anthropic key and press **Save and check**.
3. Choose **Codex** and do the same with your OpenAI key.

If a connection is listed there already, press **+ Add connection** and choose **API key** instead.

**Save and check** also asks the provider whether the key works. For Claude it sends one short message, which costs a tiny amount; for Codex it is free.

BroCrew keeps the keys you save in one file, `api-keys.json`, in its data folder. It isn't encrypted: any program running as you can read it. To replace or remove a key, open its connection in **Settings → Providers**.

## Your first conversation

Choose **New conversation** in the left rail, pick a Claude or Codex model, choose **Ask** or **Auto**, and type what you want done. With **Ask**, agents ask you before some actions; see [Safety](safety.md). Unless you choose a folder, it works in one inside BroCrew's data folder. To give an agent a folder of your own, open it on the **Team** page, choose **New conversation…**, then **Choose folder…**.

## Where your data is

BroCrew keeps your conversations, settings and saved keys in `~/Library/Application Support/@brobot2/desktop`.

**A BroCrew you run from source code on the same Mac uses the same folder.** They share your conversations, settings and keys, and only one of them runs at a time. See [Where BroCrew keeps its data](data-folder.md).

## Running from source instead

You can also run BroCrew from its source code. See the repository's README. A BroCrew run from source never checks for updates; update it with `git pull`.

## Updating and removing

- **Updates.** Stable automatic checks use brocrew.app, with GitHub as a fallback if the service cannot be reached. The request includes the installed app version; the requested file identifies Mac or Windows. Turn off **Check automatically** to send no update requests to brocrew.app. Manual checks and downloads then use GitHub. See [Updates](updates.md) for the request details and installation steps.
  - When there is a new version, press the version number, or **Update to …**, at the bottom of the left rail, then **Download**. BroCrew checks the download against the SHA-512 checksum the release publishes (fetched over HTTPS).
  - Then press **Update now** and confirm. BroCrew saves your drafts, stops your agents, installs the update and opens again, with all your open workspaces. The agents stop at once, so first answer their permission requests, and let waiting messages go or cancel them.
- **If you had BroBot or BroBot2** in Applications, move it to the Trash once BroCrew works, and take it out of the Dock if you kept it there. They use the same data, and an old copy opened by mistake would run old code on it.
- **To remove BroCrew:**
  1. If you use the WhatsApp or Google plugin, uninstall it first under **Plugins** in BroCrew's left rail. That unlinks your phone and disconnects your Google accounts. It also deletes the files agents saved with it, so copy those first.
  2. Quit BroCrew and drag it from Applications to the Trash.
  3. Your conversations, settings, keys and plugins stay in `~/Library/Application Support/@brobot2`, and so do files agents made in conversations where you chose no folder (look in `desktop/brobot-workspace` and `desktop/provider-homes`). To delete all of it, copy the files you want to keep, then delete that folder.
  4. Workspaces you added are in `BroBot workspaces` in your home folder, or where you put them. Each has its own conversations and keys.

## If something goes wrong

- **"Claude isn't set up" or "Claude isn't signed in", or the same for Codex**: open it in **Settings → Providers**. Press **Install Claude Code** if it says so, then add a key as above.
- **"BroCrew found no Claude Code"**: if Claude Code is updating, try again in a moment. If not, press **Install Claude Code** in **Settings → Providers → Claude**, then start the conversation again.
- **A key was refused**: open its connection in **Settings → Providers** and press **Check again**. If the provider still refuses it, press **Replace key**. See [API keys](api-keys.md#if-a-key-stops-working).
- **Anything else**: write to <hello@brocrew.dev>, or open an issue on [GitHub](https://github.com/brocrew/brocrew/issues). Say what you did and what BroCrew said. Never include a key; issues are public.

## More download details

You can download a ready-made build, or run BroCrew from source. Both give you the same app.

### Download

Get the latest build from the [Releases page](https://github.com/brocrew/brocrew/releases/latest):

| Your computer                        | File                              |
| ------------------------------------ | --------------------------------- |
| Mac with Apple Silicon (M1 or later) | `BroCrew-<version>-arm64.dmg`     |
| Windows 10 or 11, 64-bit             | `BroCrew-Setup-<version>-x64.exe` |

There's no Linux or Intel Mac build yet.

Both downloads are signed. The Mac download is also notarized by Apple. Windows may still show a warning for a new version at first. Download BroCrew only from this repo's Releases page. Each file's SHA-256 checksum is shown next to it there, if you want to check your download. You can also run BroCrew from source (below).

For Mac installation steps, see [Install](#install).

[Run from source](run-from-source.md).
