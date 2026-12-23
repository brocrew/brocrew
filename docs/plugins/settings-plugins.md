# Settings → Plugins

`SettingsScreen` includes Plugins only when its injected client exists or the
fixed main IPC availability check confirms a real lifecycle controller. Direct calls without a controller
return the fixed unavailable words. Test and look fixtures inject fakes.

`registerPluginSettings` accepts the person-owned lifecycle controller. It bounds
and validates catalogue cards, checks the owning main frame, selects only a
catalogue ID, and invokes install/uninstall seams. Configure asks that controller
for the verified package and authenticated own-peer binding, then opens the
[configuration host](configuration-host.md) as a native child view at the measured Settings placeholder. Bounds must fit
the owning window. Changing screens, navigation, renderer loss and window close
revoke its generation and tear it down; Configure captures admission before the catalogue await, so delayed catalogue or peer reads cannot attach after close. Each opening has a bounded random screen ID; destruction notifications carry only that ID, so an old screen cannot clear a newer screen’s renderer state.
Uninstall closes its view before invoking the lifecycle seam. The controller is
responsible for global uninstall revocation and journal/consent.

The package page proposes actions through the existing host, never committing
configuration itself. The controller's BroCrew-owned proposal callback remains
responsible for person confirmation and revision-checked Apply.

The Chrome page's reply decoder uses the host's `ok/data` and `ok:false/error` shape.
The page groups tabs within their profile card using text nodes, and has a neutral light/dark palette with BroCrew’s font stack, rounded controls and cards. The isolated page follows the OS colour scheme. `plugins/chrome/UI-PROVENANCE.json` pins the
source/destination digests. The offline smoke helper rebuilds the
archive, preserves its server/runtime bytes, updates file digests and manifest,
and verifies it using an in-memory fictional catalogue and package digests. It publishes
no catalogue.

The fixture uses birch/fir profiles and fictional example.invalid tabs. Browser
controls measure painted text in catalogue/configuration states across eight
themes at 1180/760. The separate real-Electron fixture exercises Settings,
preload, main registration, verified Chrome assets, own-peer reads, install and
uninstall fakes, and destruction. Chrome's own flat system-colour surfaces are
measured separately in that isolated view. Captures include the main Settings
page/card and the native plugin-page crop; Electron captures child views
separately. The fixture sizes its container at both widths without changing the
application's existing global minimum-width policy.
