const gb = (bytes) => (bytes / 1e9).toFixed(1)

/** What differs between the two parts of the plugin. */
const WORDS = {
  speech: {
    about: 'For dictation. Made for Darija mixed with French and English.',
    uses: (memory) => `Uses about ${memory} GB of memory while it works.`,
    ready: 'Choose Private Speech at the microphone.',
    remove: 'Delete download',
    sure: 'Delete the download? Dictation with Private Speech stops working until you download it again.',
  },
  voices: {
    about: 'Agents speak to you, with voices they choose.',
    uses: (memory) =>
      `Uses about ${memory} GB of memory while they speak. May be slow on smaller Macs.`,
    ready: 'Choose who speaks in a conversation, with the arrow beside Read aloud.',
    remove: 'Delete voices',
    sure: "Delete the voices? Agents and Read aloud can't use them until you download them again.",
  },
}

/**
 * What the page says and offers for one part in each state. `bar` is how much is done, or true
 * while unknown, and `ready` that the part can be used now; `asking` is set once the person pressed
 * Delete.
 */
export function shown(part, { [part]: now, uses }, asking) {
  const words = WORDS[part]
  const size = `${gb(now.total)} GB`
  const download = (label) => [label, 'download']
  const unfinished = now.done ? [['Delete download', 'ask']] : []
  const states = {
    none: () => ({
      says: [words.about, words.uses(uses[part])],
      buttons: [download(`Download ${size}`)],
    }),
    downloading: () => ({
      says: [`Downloading… ${gb(now.done)} of ${size}`],
      bar: now.done / now.total,
      buttons: [['Stop', 'stop']],
    }),
    checking: () => ({ says: ['Checking…'], bar: true }),
    stopped: () => ({
      says: [
        `The download stopped at ${gb(now.done)} of ${size}.${now.lost ? ' Check your internet connection.' : ''}`,
      ],
      bar: now.done / now.total,
      buttons: [download('Continue'), ...unfinished],
    }),
    ready: () => ({
      says: [`Ready. Uses ${size} of disk space.`, words.ready],
      ready: true,
      buttons: [[words.remove, 'ask']],
    }),
    'no-room': () => ({
      says: [`Not enough disk space. Free up ${gb(now.missing)} GB.`],
      buttons: [download('Try again')],
    }),
    damaged: () => ({
      says: ['The download was damaged.'],
      buttons: [download('Download again'), ...unfinished],
    }),
  }
  if (asking && ['ready', 'stopped', 'damaged'].includes(now.state))
    return {
      says: [now.state === 'ready' ? words.sure : 'Delete the download?'],
      buttons: [
        [`Delete ${gb(now.state === 'ready' ? now.total : now.done)} GB`, 'delete'],
        ['Cancel', 'keep'],
      ],
    }
  return states[now.state]()
}
