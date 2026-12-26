/** What an MCP request's handler is given to tell its caller something while the call runs. */
export interface ProgressExtra {
  sendNotification(notification: {
    method: 'notifications/progress'
    params: { progressToken: string | number; progress: number; message?: string }
  }): Promise<void>
}

/**
 * Says one call is still being worked on, if its caller asked to hear. Each report is numbered
 * after the last; a caller that is gone is no error.
 */
export function progressReporter(
  params: { _meta?: { progressToken?: string | number } & Record<string, unknown> },
  extra: ProgressExtra,
): (message?: string) => void {
  let progress = 0
  return (message) => {
    const progressToken = params._meta?.progressToken
    if (progressToken === undefined) return
    void extra
      .sendNotification({
        method: 'notifications/progress',
        params: { progressToken, progress: ++progress, ...(message !== undefined && { message }) },
      })
      .catch(() => undefined)
  }
}
