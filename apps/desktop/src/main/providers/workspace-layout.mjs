import {
  workspaceInstructionFile as claudeFile,
  conversationDirectories as claudeDirectories,
  pluginDirectories as claudePluginDirectories,
  homeSigns as claudeSigns,
  signInFile as claudeSignIn,
} from './claude/layout.mjs'
import {
  workspaceInstructionFile as codexFile,
  conversationDirectories as codexDirectories,
  pluginDirectories as codexPluginDirectories,
  homeSigns as codexSigns,
  signInFile as codexSignIn,
} from './codex/layout.mjs'
import {
  homeSigns as opencodeSigns,
  conversationDirectories as opencodeDirectories,
  pluginDirectories as opencodePluginDirectories,
} from './opencode/layout.mjs'

// Names retained by the old workspace-file format, in its original order.
export const workspaceInstructionNames = [claudeFile, codexFile]
/** Provider-owned transcript folders; the storage walker applies this layout uniformly. */
const providerConversationDirectories = new Map([
  ['claude', claudeDirectories],
  ['codex', codexDirectories],
  ['opencode', opencodeDirectories],
])
const providerPluginDirectories = new Map([
  ['claude', claudePluginDirectories],
  ['codex', codexPluginDirectories],
  ['opencode', opencodePluginDirectories],
])

// Paths below provider-homes are given as their parts. A folder rule says whether a walk goes in;
// a file rule says whether a file there counts.

/** Whether the parts stay inside the one folder that holds the profiles' homes. */
function inTheHomes(parts) {
  return parts.length === 0 || parts[0] === 'default'
}

/** A folder that may hold provider history. */
export function mayHoldProviderHistory(parts) {
  if (!inTheHomes(parts)) return false
  if (parts.length < 3) return true
  const directories = providerConversationDirectories.get(parts[2])
  return directories !== undefined && (parts.length < 4 || directories.includes(parts[3]))
}

/** A file that is provider history: inside one of a provider home's conversation folders. */
export function isProviderHistory(parts) {
  return parts.length >= 4 && mayHoldProviderHistory(parts)
}

/** A provider-owned plugin directory, including its catalogue cache. */
export function mayHoldProviderPlugins(parts) {
  if (!inTheHomes(parts)) return false
  if (parts.length < 3) return true
  const directories = providerPluginDirectories.get(parts[2])
  return (
    directories !== undefined &&
    directories.some((directory) =>
      parts.slice(3).every((part, index) => index >= directory.length || part === directory[index]),
    )
  )
}

export function isProviderPluginData(parts) {
  if (parts.length < 3 || !mayHoldProviderPlugins(parts)) return false
  return providerPluginDirectories
    .get(parts[2])
    .some((directory) => parts.length >= 3 + directory.length)
}

/** One of a provider home's plugin folders itself. */
export function isProviderPluginFolder(parts) {
  if (!mayHoldProviderPlugins(parts)) return false
  return (
    providerPluginDirectories
      .get(parts[2])
      ?.some(
        (directory) =>
          directory.length === parts.length - 3 &&
          directory.every((part, at) => part === parts[3 + at]),
      ) ?? false
  )
}

/** A folder that may hold a profile's own work. */
export function mayHoldAProfilesWork(parts) {
  return inTheHomes(parts) && (parts.length < 3 || !providerConversationDirectories.has(parts[2]))
}

/** A file that is a profile's own work: inside its home and outside its provider homes. */
export function isAProfilesWork(parts) {
  return parts.length >= 3 && mayHoldAProfilesWork(parts)
}

/** Whether these are the names in a provider's home, whatever that folder is called. */
export function isAProvidersHome(names) {
  return (
    names.includes(claudeSignIn) ||
    [claudeSigns, codexSigns, opencodeSigns].some(
      (signs) => signs.names.filter((name) => names.includes(name)).length >= signs.least,
    )
  )
}

/** Whether a folder with these names at its top was made to keep a provider's home or sign-in. */
export function keepsAProvidersHome(names) {
  return names.some((name) => name === codexSignIn || providerConversationDirectories.has(name))
}
