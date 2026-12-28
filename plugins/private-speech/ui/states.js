const gb = (bytes) => (bytes / 1e9).toFixed(1)

/**
 * What the page says and offers in each state. `bar` is how much is done, or true while unknown;
 * `asking` is set once the person pressed Delete.
 */
export function shown({ speech, uses }, asking) {
  const size = `${gb(speech.total)} GB`
  const download = (label) => [label, 'download']
  const states = {
    none: () => ({
      says: [
        'fihrIA, made for Darija mixed with French and English. It makes more mistakes in plain English.',
        `Uses about ${uses} GB of memory while it works.`,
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
    'no-room': () => ({
      says: [`Not enough disk space. Free up ${gb(speech.missing)} GB.`],
      buttons: [download('Try again')],
    }),
    damaged: () => ({
      says: ['The download was damaged.'],
      buttons: [download('Download again'), ...(speech.done ? [['Delete download', 'ask']] : [])],
    }),
  }
  if (asking && ['ready', 'stopped', 'damaged'].includes(speech.state))
    return {
      says: [
        speech.state === 'ready'
          ? 'Delete the download? Private Speech stops working until you download it again.'
          : 'Delete the download?',
      ],
      buttons: [
        [`Delete ${gb(speech.state === 'ready' ? speech.total : speech.done)} GB`, 'delete'],
        ['Cancel', 'keep'],
      ],
    }
  return states[speech.state]()
}
