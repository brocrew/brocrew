# Installing BroCrew on Windows

Windows can still warn about a new version at first; these steps cover that warning and setting up your API keys.

## Before you install

- **Windows 10 or 11, 64-bit (x64).**
- **Not tested yet on a PC your organisation manages.** If your work or school controls how Claude Code connects, BroCrew may not be able to use your own Anthropic API key there.
- **Git for Windows, recommended.** Claude runs its commands best in Git Bash, so install Git for Windows from <https://git-scm.com/download/win> first, with the default options.
- **Claude Code, to use Claude agents.** Install Claude Code first, from Anthropic: <https://code.claude.com/docs/en/setup>. Or let BroCrew install it when you add your key. BroCrew does not include it: it runs the Claude Code installed on your PC. Codex comes with BroCrew.
- **An API key for each agent you want to use:**
  - Claude: an Anthropic API key, from <https://platform.claude.com/settings/keys>.
  - Codex: an OpenAI API key, from <https://platform.openai.com/api-keys>.

  What the agents do is billed to the account the key belongs to. See [API keys](api-keys.md).

## Install

1. Download `BroCrew-Setup-….exe` from the latest release on the repository's **Releases** page. If your browser says the file is not commonly downloaded, choose to keep it.
2. Open it. If Windows shows **"Windows protected your PC"**, choose **More info**, then **Run anyway**. A signature does not guarantee that SmartScreen will show no warning.
3. When the installer asks who to install for, choose **Only for me**, so it does not ask for an administrator. Keep the suggested folder or pick another, and finish.
4. Open **BroCrew** from the Start menu or the desktop shortcut. The first start takes a little longer.

## Add your API keys

1. In BroCrew, open **Settings** in the left rail, then **Providers**.
2. Choose **Claude**. If it says Claude Code isn't installed, press **Install Claude Code** first. Then press **+ API key**, paste your Anthropic key and press **Save and check**.
3. Choose **Codex** and do the same with your OpenAI key.

If a connection is listed there already, press **+ Add connection** and choose **API key** instead.

**Save and check** also asks the provider whether the key works. For Claude it sends one short message, which costs a tiny amount; for Codex it is free.

BroCrew keeps the keys you save in one file, `api-keys.json`, in its data folder. It isn't encrypted: any program running as you can read it. To replace or remove a key, open its connection in **Settings → Providers**.

## Your first conversation

Choose **New conversation** in the left rail, pick a Claude or Codex model, choose **Ask** or **Auto**, and type what you want done. With **Ask**, agents ask you before some actions; see [Safety](safety.md). Unless you choose a folder, it works in one inside BroCrew's data folder. To give an agent a folder of your own, open it on the **Team** page, choose **New conversation…**, then **Choose folder…**.

## If something goes wrong

- **"Claude isn't set up" or "Claude isn't signed in", or the same for Codex**: open it in **Settings → Providers**. Press **Install Claude Code** if it says so, then add a key as above.
- **"BroCrew found no Claude Code"**: if Claude Code is updating, try again in a moment. If not, press **Install Claude Code** in **Settings → Providers → Claude**, then start the conversation again.
- **A key was refused**: open its connection in **Settings → Providers** and press **Check again**. If the provider still refuses it, press **Replace key**. See [API keys](api-keys.md#if-a-key-stops-working).
- **Codex refuses every command and file change and never asks you**, although you chose Ask: your PC may have a machine-wide Codex setting for its Windows sandbox. Ask whoever set up the PC.
- **Anything else**: write to <hello@brocrew.dev>, or open an issue on [GitHub](https://github.com/brocrew/brocrew/issues). Say what you did and what BroCrew said. Never include a key; issues are public.

## Updating and removing

- **Updates.** Stable automatic checks use brocrew.app, with GitHub as a fallback if the service cannot be reached. The request includes the installed app version; the requested file identifies Mac or Windows. Turn off **Check automatically** to send no update requests to brocrew.app. Manual checks and downloads then use GitHub. See [Updates](updates.md) for the request details. When there is a new version, you choose to download it; BroCrew checks it against the SHA-512 checksum the release publishes, and installs it when you choose to restart, once nothing is running. You can also run a newer installer from the Releases page over the old one.
- **If you have BroBot or BroBot2 installed**, the BroCrew installer replaces it. Your conversations, settings and saved keys stay, and the Start menu entry and desktop shortcut are now called BroCrew. The app keeps the folder the old one was installed in, and BroCrew goes in a folder inside it, such as `…\Programs\BroBot\BroCrew`: that is expected. If you pinned the old app to the taskbar, unpin it and pin BroCrew instead. If you installed it for all users rather than only for yourself, choose the same again, or uninstall it first: otherwise you get both.
- **If you also run BroCrew from source** on the same PC, both use the same data folder, so they share your conversations, settings and keys, and only one can run at a time. See [Where BroCrew keeps its data](data-folder.md). A BroCrew run from source never checks for updates; update it with `git pull`.
- **To remove BroCrew:**
  1. If you use the WhatsApp or Google plugin, uninstall it first under **Plugins** in BroCrew's left rail. That unlinks your phone and disconnects your Google accounts. It also deletes the files agents saved with it, so copy those first.
  2. In Windows, go to **Settings → Apps**, find BroCrew, and choose **Uninstall**.
  3. Your conversations, settings, keys and plugins stay in `%APPDATA%\@brobot2`, and so do files agents made in conversations where you chose no folder (look in `desktop\brobot-workspace` and `desktop\provider-homes`). To delete all of it, copy the files you want to keep, then delete that folder.
  4. Workspaces you added are in `BroBot workspaces` in your user folder, or where you put them. Each has its own conversations and keys.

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

**On Windows**:

1. If your browser says the file isn't commonly downloaded, choose **Keep**.
2. Open the installer. If Windows shows **"Windows protected your PC"**, click **More info**, then **Run anyway**.
3. Choose **Only for me**, so no administrator is needed, and finish the install.
4. Open **BroCrew** from the Start menu. The first start takes a little longer.

We recommend installing [Git for Windows](https://git-scm.com/download/win) first, with its default options: Claude runs its commands best in Git Bash.

More detail, including uninstalling: [Mac](install-macos.md) · [Windows](install-windows.md).

[Run from source](run-from-source.md).
