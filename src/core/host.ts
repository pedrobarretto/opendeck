import WebSocket from 'ws'
import { z } from 'zod'

/**
 * The part of the StreamDock plugin protocol OpenDeck uses. The deck app starts
 * `node index.mjs -port N -pluginUUID X -registerEvent E -info {...}`.
 */
const argsSchema = z.object({ port: z.coerce.number().int().positive(), pluginUUID: z.string(), registerEvent: z.string() })

export const parseArgs = (argv: string[]) => {
  const pairs = argv.flatMap((arg, index) => (arg.startsWith('-') && index % 2 === 0 ? [[arg.replace(/^-+/, ''), argv[index + 1]]] : []))
  return argsSchema.safeParse(Object.fromEntries(pairs))
}

const settings = z.looseObject({ slot: z.string().optional() }).catch({})
const coordinates = z.object({ column: z.number(), row: z.number() })
const onKey = { context: z.string(), device: z.string().default('') }

const messageSchema = z.discriminatedUnion('event', [
  z.object({ event: z.literal('willAppear'), ...onKey, payload: z.object({ settings, coordinates: coordinates.optional() }) }),
  z.object({ event: z.literal('willDisappear'), ...onKey }),
  z.object({ event: z.literal('keyDown'), ...onKey }),
  z.object({ event: z.literal('keyUp'), ...onKey }),
  z.object({ event: z.literal('didReceiveSettings'), ...onKey, payload: z.object({ settings }) }),
  z.object({ event: z.literal('sendToPlugin'), context: z.string(), action: z.string().default(''), payload: z.unknown() }),
  z.object({ event: z.literal('propertyInspectorDidAppear'), context: z.string(), action: z.string().default('') }),
  z.object({ event: z.literal('deviceDidConnect') }),
  z.object({ event: z.literal('deviceDidDisconnect'), device: z.string() }),
  z.object({ event: z.literal('systemDidWakeUp') }),
])
export type HostMessage = z.output<typeof messageSchema>

/** Unknown events are normal: the host sends more than we use. */
export const parseMessage = (data: string): HostMessage | undefined => {
  try {
    return messageSchema.safeParse(JSON.parse(data)).data
  } catch {
    return undefined
  }
}

export type HostCommand =
  | { event: 'setImage'; context: string; payload: { image: string; target: 0 } }
  | { event: 'setTitle'; context: string; payload: { title: string; target: 0 } }
  | { event: 'showAlert' | 'showOk'; context: string }
  | { event: 'sendToPropertyInspector'; action: string; context: string; payload: unknown }

export type HostLink = { send: (command: HostCommand) => void; close: () => void }

/**
 * Keeps one connection to the deck app. A dropped socket is retried for a short
 * while; when the app is really gone the process must end, or orphans pile up.
 */
export const connectHost = (options: {
  port: number
  uuid: string
  registerEvent: string
  onOpen: () => void
  onMessage: (message: HostMessage) => void
  /** The socket dropped. The host announces every key again after a reconnect. */
  onDrop: () => void
  onGone: () => void
  log: (message: string) => void
  /** Whether the app that started us still runs. After a restart it listens on the same port, and has started a plugin of its own. */
  hostRuns?: () => boolean
  retryMs?: number[]
}): HostLink => {
  const retries = options.retryMs ?? [250, 500, 1000, 2000, 4000]
  let attempt = 0
  let closed = false
  let retry: NodeJS.Timeout | undefined
  let socket: WebSocket

  const giveUp = () => {
    closed = true
    options.log('host is gone')
    options.onGone()
  }

  const open = () => {
    if (options.hostRuns?.() === false) return giveUp()
    socket = new WebSocket(`ws://127.0.0.1:${options.port}`)
    socket.on('open', () => {
      attempt = 0
      socket.send(JSON.stringify({ event: options.registerEvent, uuid: options.uuid }))
      options.onOpen()
    })
    socket.on('message', (data) => {
      const message = parseMessage(data.toString())
      if (message) options.onMessage(message)
    })
    socket.on('error', (error) => options.log(`socket error: ${error.message}`))
    socket.on('close', () => {
      if (closed) return
      options.onDrop()
      const wait = retries[attempt++]
      if (wait === undefined) return giveUp()
      retry = setTimeout(open, wait)
    })
  }
  open()

  return {
    send: (command) => {
      if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify(command))
    },
    close: () => {
      closed = true
      clearTimeout(retry)
      socket.close()
    },
  }
}
