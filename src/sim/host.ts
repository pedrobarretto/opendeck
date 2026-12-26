import { once } from 'node:events'
import { WebSocketServer, type WebSocket } from 'ws'
import { z } from 'zod'

const commandSchema = z.looseObject({ event: z.string(), context: z.string().optional(), payload: z.looseObject({}).optional() })
export type ReceivedCommand = z.output<typeof commandSchema>

/** Speaks the deck app's side of the protocol, to run the packaged plugin without the app. */
export const createSimHost = async (port = 0) => {
  const server = new WebSocketServer({ port, host: '127.0.0.1' })
  await once(server, 'listening')
  const address = server.address()
  const received: ReceivedCommand[] = []
  const waiting = new Set<{ match: (command: ReceivedCommand) => boolean; done: (command: ReceivedCommand) => void }>()
  let socket: WebSocket | undefined

  server.on('connection', (next) => {
    socket = next
    next.on('message', (data) => {
      const command = commandSchema.parse(JSON.parse(data.toString()))
      received.push(command)
      for (const waiter of waiting) {
        if (!waiter.match(command)) continue
        waiting.delete(waiter)
        waiter.done(command)
      }
    })
  })

  return {
    port: address && typeof address === 'object' ? address.port : port,
    received,
    send: (message: unknown) => socket?.send(JSON.stringify(message)),
    /** The next matching command, not one already received. Waits long, because a busy Mac starts programs slowly. */
    next: (match: (command: ReceivedCommand) => boolean, timeoutMs = 20_000) =>
      new Promise<ReceivedCommand>((resolve, reject) => {
        const timer = setTimeout(() => {
          waiting.delete(waiter)
          reject(new Error('The plugin did not send the expected command'))
        }, timeoutMs)
        const waiter = {
          match,
          done: (command: ReceivedCommand) => {
            clearTimeout(timer)
            resolve(command)
          },
        }
        waiting.add(waiter)
      }),
    drop: () => socket?.terminate(),
    close: () => {
      for (const client of server.clients) client.terminate()
      return new Promise<void>((resolve) => server.close(() => resolve()))
    },
  }
}
