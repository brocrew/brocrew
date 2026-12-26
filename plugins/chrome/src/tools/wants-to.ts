/**
 * What each tool does, in the words a person reads when an agent has to ask: "BroBot wants to …".
 * They have to be true for every call of the tool; what exactly is asked stands below them.
 */
export const WANTS_TO: Readonly<Record<string, string>> = {
  // Looking at pages.
  snapshot: 'read a page in Chrome',
  screenshot: 'take a picture of a page in Chrome',
  wait_for: 'wait for a page in Chrome',
  network: 'see what a page in Chrome loads',
  console: 'read the technical messages of a page in Chrome',
  // Going to pages, and tabs.
  open_tab: 'open a page in Chrome',
  navigate: 'load a page in a Chrome tab',
  list_tabs: 'see which tabs are open in Chrome',
  show_tab: 'bring a Chrome tab to the front',
  close_tab: 'close a Chrome tab',
  // Doing something on a page.
  click: 'click on a page in Chrome',
  fill: 'fill in a field on a page in Chrome',
  type: 'type on a page in Chrome',
  press_key: 'press keys on a page in Chrome',
  select: 'choose from a list on a page in Chrome',
  hover: 'point at something on a page in Chrome',
  scroll: 'scroll a page in Chrome',
  mouse: 'use the mouse on a page in Chrome',
  handle_dialog: 'answer a message box of a page in Chrome',
  evaluate: 'run code on a page in Chrome',
  // Files.
  upload_file: 'upload files to a page in Chrome',
  download: 'download a file from a page in Chrome',
  wait_for_download: 'save a file that a page in Chrome downloads',
  download_url: "download a file with a Chrome profile's sign-ins",
  // Profiles, settings and extensions.
  list_browser_profiles: 'see the Chrome profiles',
  create_browser_profile: 'make a new Chrome profile',
  set_browser_profile_description: "change a Chrome profile's description",
  delete_browser_profile: 'delete a Chrome profile and everything in it',
  get_settings: "see a Chrome profile's settings",
  set_setting: 'change a setting of a Chrome profile',
  list_extensions: "see a Chrome profile's extensions",
  install_extension: 'ask you to install a Chrome extension',
  remove_extension: 'ask you to remove a Chrome extension',
}
