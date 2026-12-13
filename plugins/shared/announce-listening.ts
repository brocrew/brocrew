/** Tells the app's plugin host which port this plugin's server listens on, when it has a parent. */
export function announceListening(server: { address(): unknown }): void {
  if (!process.connected) return
  process.send?.({
    channel: 'brocrew-plugin-node:v1',
    runId: process.env.BROCREW_PLUGIN_RUN_ID,
    type: 'listening',
    port: (server.address() as { port: number }).port,
  })
}
