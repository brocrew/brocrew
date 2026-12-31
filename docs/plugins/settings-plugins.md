# Settings → Plugins

`SettingsScreen` includes Plugins only when its injected client exists or the
fixed main IPC availability check confirms a real lifecycle controller. Direct calls without a controller
return the fixed unavailable words. Test and look fixtures inject fakes.

`registerPluginSettings` accepts the person-owned lifecycle controller. It bounds
and validates catalogue cards, checks the owning main frame, selects only a
catalogue ID, and invokes install, update and uninstall seams. Configure asks that controller
for the verified package and authenticated own-peer binding, then opens the
[configuration host](configuration-host.md) as a native child view at the measured Settings placeholder. Bounds must fit
the owning window. Changing screens, navigation, renderer loss and window close
revoke its generation and tear it down; Configure captures admission before the catalogue await, so delayed catalogue or peer reads cannot attach after close. Each opening has a bounded random screen ID; destruction notifications carry only that ID, so an old screen cannot clear a newer screen’s renderer state.
Uninstall sends the removal first and then closes the view; only the removal decides the answer.
The controller is responsible for global uninstall revocation and the saved state and consent.

The person's press on the package page is the confirmation. The page never writes configuration
itself: its proposal goes to the plugin service, which checks the installation and the page's
revision and then asks the plugin to apply it.

The Chrome page's reply decoder uses the host's `ok/data` and `ok:false/error` shape.
The page groups tabs within their profile card using text nodes, and has a neutral light/dark palette with BroCrew’s font stack, rounded controls and cards. The isolated page follows the OS colour scheme.
