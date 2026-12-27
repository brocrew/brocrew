import net from 'node:net'
import { existsSync, writeFileSync } from 'node:fs'
const [target, pause, held, ready] = process.argv.slice(2)
net
  .createServer((client) => {
    const upstream = net.connect(Number(target), '127.0.0.1')
    const close = () => {
      upstream.destroy()
      client.destroy()
    }
    upstream.on('error', close).on('close', close).pipe(client)
    client.on('error', close).on('close', close)
    client.on('data', (bytes) => {
      if (!existsSync(pause)) {
        upstream.write(bytes)
        return
      }
      client.pause()
      writeFileSync(held, '')
      const wait = setInterval(() => {
        if (existsSync(pause) && !client.destroyed) return
        clearInterval(wait)
        if (client.destroyed) return
        upstream.write(bytes)
        client.resume()
      }, 25)
    })
  })
  .listen(35449, '127.0.0.1', () => writeFileSync(ready, ''))
