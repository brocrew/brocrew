# Updates

Downloadable release builds check for updates shortly after launch and once a day when **Check automatically** is on. Stable checks ask `https://brocrew.app/update/` for release information. The request includes the installed app version. The requested file identifies Mac or Windows. The app sends no user or installation ID, cookies, account details, files, projects or conversations with these requests. As with any internet connection, the server receives the connection’s IP address.

If a check through brocrew.app times out after 60 seconds, encounters a network error or receives a server error (5xx), that check uses GitHub instead. A client error (4xx) or invalid update information stops the check without a GitHub retry.

Turn off **Check automatically** in the menu that opens when you press the version number, or **Update to …**, at the bottom of the left rail. With it off, the app starts no new update requests to brocrew.app. Manual **Check** and **Download** still work through GitHub, including for an update offered before you turned the switch off.

No new version of BroCrew downloads or installs until you choose it. An installed plugin can update by itself when BroCrew starts, if the new version has the same publisher and asks for no new access. With automatic checks on, downloads offered through brocrew.app start there. The installed app version is the only query parameter the app adds to requests to brocrew.app. The existing SHA-512 download checks and Windows installer signature checks remain in place. A failed download check prevents installation.

A signed Windows build only accepts automatic updates that carry a valid signature from the same publisher. Older and test builds may be unsigned. A signed installer can still show a SmartScreen warning while it earns reputation; see the [Windows install guide](install-windows.md).

On Windows, BroCrew installs when you choose to restart, once nothing is running.

On a Mac, press **Download**, then **Update now**, and confirm. BroCrew saves your drafts, stops your agents, installs the update and opens again. The agents stop at once, so first answer their permission requests, and let waiting messages go or cancel them.

BroCrew run from source never checks; update it with `git pull`.

Coming from BroCrew 0.2.17 or older? Open your workspace in [BroCrew 0.2.18](https://github.com/brocrew/brocrew/releases/tag/v0.2.18) first, then update to the newest version. Your conversations stay; API keys have to be added again.
