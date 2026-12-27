# Plugins

Plugins let agents use other programs and services. Press **Plugins** in the left rail, then **Install** on the one you want. BroCrew shows what it can reach; press **Install** again. The plugin's own page then opens, with what is left to set up. After that, just ask an agent.

| Plugin         | What agents can do                                                                                   | What you need                                                                                                                |
| -------------- | ---------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| **Chrome**     | Read pages, use sites and save files, in a Chrome window apart from your own                         | Google Chrome on your computer. Create a profile first. For a site with a sign-in, press **Open window** and sign in there.  |
| **WhatsApp**   | Read your chats once you turn on **Read conversations**; read and write in the groups you turn on     | A phone with WhatsApp. Press **Link a phone** and scan the code.                                                             |
| **Google**     | Read Gmail and write drafts; there's no tool for sending. Find, read and save files in Google Drive. Mac only for now | A Google account. Google may say it hasn't verified the app: choose **Advanced**, then **Continue**.                          |
| **ElevenLabs** | Speak aloud on your computer                                                                         | An ElevenLabs API key. The text goes to ElevenLabs, and speech uses your credits.                                                                  |

- **Updating.** When there is a newer version, the plugin's card shows **Update**. BroCrew can also install it by itself when it starts, if the new version has the same publisher and asks for no new access.
- **Uninstalling.** Chrome's profiles and downloads stay on your computer. WhatsApp, Google and ElevenLabs delete what they kept there, including your ElevenLabs key and the files agents saved with WhatsApp or Google. Copy what you want to keep first. WhatsApp is also unlinked from your phone, and your Google accounts are disconnected; if that can't be confirmed, BroCrew tells you where to do it yourself.
- **Safety.** BroCrew downloads plugins from their GitHub releases and checks them before they run. Plugins run with your computer user’s rights; they are not sandboxed. A plugin's switches limit only the plugin's own tools: WhatsApp, Google and ElevenLabs keep their sign-ins and data in files that aren't encrypted, so a command an agent runs could read them directly. See [Safety](safety.md).

## If something doesn't work

- **The list of plugins doesn't load:** check that your computer is online. The list then comes by itself.
- **"Install Google Chrome, then try again."** Install it from <https://www.google.com/chrome/>. BroCrew doesn't need a restart.
- **The WhatsApp code has expired:** press **Show a new code**.
- **Google isn't in the list:** it is not available on Windows yet.
