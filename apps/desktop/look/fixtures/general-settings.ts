import { useAttentionSignals } from '../../src/renderer/src/composables/useAttentionSignals'
import { dockLabelBridge } from './dock-label'

export function prepareGeneralSettings() {
  useAttentionSignals().value = true
  localStorage.removeItem('brobot2.debugMode')
  dockLabelBridge('Atlas workspace')
  window.api = {
    ...window.api,
    logging: {
      getLogging: async () => ({
        debug: false,
        path: '/fictional/Atlas/logs/brocrew.log',
        servicePath: null,
      }),
      setLoggingDebug: async (debug) => ({
        debug,
        path: '/fictional/Atlas/logs/brocrew.log',
        servicePath: null,
      }),
    },
  }
}
