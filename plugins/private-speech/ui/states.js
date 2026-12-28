const gb = (bytes) => (bytes / 1e9).toFixed(1)

/**
 * What the page says and offers in each state. `bar` is how much is done, or true while unknown;
 * `asking` is set once the person pressed Delete.
 */
export function shown({ speech, memory, uses }, asking) {
  const size = `${gb(speech.total)} GB`
  const download = (label) => [label, 'download']
  if (memory?.enough === false)
    return {
      says: [
        `Private Speech can't run on this computer. It needs ${memory.needed} GB of memory, and this one has ${memory.here}.`,
      ],
    }
  const states = {
    none: () => ({
      says: [
        'fihrIA, made for Darija mixed with French and English.',
        `Uses about ${uses} GB of memory while it works.`,
        ...(memory ? [`This computer has ${memory.here}, so other programs may get slow.`] : []),
      ],
      buttons: [download(`Download ${size}`)],
    }),
    downloading: () => ({
      says: [`Downloading… ${gb(speech.done)} of ${size}`],
      bar: speech.done / speech.total,
      buttons: [['Stop', 'stop']],
    }),
    checking: () => ({ says: ['Checking…'], bar: true }),
    stopped: () => ({
      says: [
        `The download stopped at ${gb(speech.done)} of ${size}.${speech.lost ? ' Check your internet connection.' : ''}`,
      ],
      bar: speech.done / speech.total,
      buttons: [download('Continue'), ...(speech.done ? [['Delete download', 'ask']] : [])],
    }),
    ready: () => ({
      says: [`Ready. Uses ${size} of disk space.`, 'Choose Private Speech at the microphone.'],
      buttons: [['Delete download', 'ask']],
    }),
    deleting: () => ({ says: ['Deleting…'], bar: true }),
    'no-room': () => ({
      says: [`Not enough disk space. Free up ${gb(speech.missing)} GB.`],
      buttons: [download('Try again')],
    }),
    damaged: () => ({
      says: ['The download was damaged and has been deleted.'],
      buttons: [download('Download again')],
    }),
  }
  if (asking && ['ready', 'stopped'].includes(speech.state))
    return {
      says: ['Delete the download? Private Speech stops working until you download it again.'],
      buttons: [
        [`Delete ${gb(speech.state === 'ready' ? speech.total : speech.done)} GB`, 'delete'],
        ['Cancel', 'keep'],
      ],
    }
  return states[speech.state]()
}
