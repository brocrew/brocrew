window.createPluginUiRpc = (getRevision, isClosed) => {
  const channel = 'brocrew-plugin-ui:v1'
  const pending = new Map()
  let next = 0
  function rpc(method, payload) {
    if (pending.size >= 4 || isClosed()) return Promise.reject(new Error('busy'))
    const requestId = String(++next)
    return new Promise((resolve, reject) => {
      pending.set(requestId, { resolve, reject })
      window.postMessage(
        { channel, requestId, method, payload, configRevision: getRevision() },
        location.origin,
      )
    })
  }
  window.addEventListener('message', (event) => {
    if (event.source !== window || event.origin !== location.origin) return
    const packet = event.data
    if (!packet || packet.channel !== channel || typeof packet.ok !== 'boolean') return
    const request = pending.get(packet.requestId)
    if (!request) return
    pending.delete(packet.requestId)
    if (!packet.ok)
      request.reject(new Error(typeof packet.error === 'string' ? packet.error : 'unavailable'))
    else request.resolve(packet.data)
  })
  function close() {
    for (const request of pending.values()) request.reject(new Error('closed'))
    pending.clear()
  }
  return { rpc, close, hasPending: () => pending.size > 0 }
}
