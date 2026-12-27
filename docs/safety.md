# Safety

BroCrew doesn't sandbox its agents itself. What an agent may do is decided by Claude's or Codex's own permission system, the same one you'd get running their command-line tools directly:

- **Claude**, in "ask" mode, asks you before each new kind of action, such as running a command or changing a file. It also asks before it hands BroCrew a file that it would have to ask to read, for example to attach it to a question. Without asking, it reads files in the conversation's folder and runs simple commands that only read, such as `ls` or `git status`.
- **Codex**, in "ask" mode, works the way Codex itself does by default: it runs commands inside its own sandbox without asking you, and asks before anything past that. Inside the sandbox, commands can read anything your account can, change files only in the conversation's folder and temporary folders, and have no network access. On Windows, unless you have set up Codex's sandbox, there is none: Codex asks you before every command and file change, even one that only reads, and what you approve runs with your account's full rights.
- **"Auto" mode** switches the approvals off, and Codex then runs without its sandbox. Your first choice between Ask and Auto also applies to later new conversations, until you change it in **Settings → General**. You can still choose differently for each one.

One rule BroCrew enforces itself: a new conversation that an agent starts runs in the starter's mode. But an agent in "ask" mode can give work to a conversation that already runs in "auto" mode, and a service starts in the mode you had set for new conversations.

Agents run with your user account's permissions. A command an agent runs can read anything your account can: your files, and credentials stored for your account, such as other apps' saved logins and keys. So approve commands the way you would in your own terminal.

**BroCrew can start turns by itself.** A job an agent scheduled, work one agent hands another, a reminder to an agent that stopped with work still open, or a turn picked up again after a restart, or after Claude Code or Codex stopped in the middle of one: each is a turn you didn't type, and your provider bills it like any other. BroCrew never picks up again a turn that was stopped, and sends no reminders to a conversation you stopped until you write to it again.

Plugins run with your computer user’s rights; they are not sandboxed. Install only plugins you trust. A plugin's switches, such as WhatsApp's **Read conversations**, limit only the plugin's own tools. WhatsApp, Google and ElevenLabs keep their sign-ins and data in files that aren't encrypted, so a command an agent runs could read them directly.

**Your API keys.** BroCrew keeps them in a file that isn't encrypted. Agents run as you, so the commands they run can read your keys. Give agents a key you are comfortable with them using. See [API keys](api-keys.md).
