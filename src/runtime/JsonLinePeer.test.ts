// @vitest-environment node

import { once } from 'node:events'
import { createConnection, createServer, type AddressInfo, type Socket } from 'node:net'
import { afterEach, describe, expect, it } from 'vitest'
import { JsonLinePeer } from './JsonLinePeer'

const sockets: Socket[] = []

afterEach(() => {
  for (const socket of sockets.splice(0)) socket.destroy()
})

describe('JsonLinePeer', () => {
  it('round-trips a logical message larger than one physical frame', async () => {
    let serverPeer!: JsonLinePeer
    let acceptFrame: (value: unknown) => void = () => undefined
    const received = new Promise<unknown>((resolve) => { acceptFrame = resolve })
    const server = createServer((socket) => {
      sockets.push(socket)
      serverPeer = new JsonLinePeer(socket, acceptFrame)
    })
    server.listen(0, '127.0.0.1')
    await once(server, 'listening')

    const address = server.address() as AddressInfo
    const socket = createConnection(address.port, address.address)
    sockets.push(socket)
    await once(socket, 'connect')
    const clientPeer = new JsonLinePeer(socket, () => undefined)
    const frame = {
      id: 'large-snapshot',
      data: '\u001b[31m한🙂'.repeat(350_000),
    }

    expect(clientPeer.send(frame)).toBe(true)
    await expect(received).resolves.toEqual(frame)

    clientPeer.close()
    serverPeer.close()
    await new Promise<void>((resolve) => server.close(() => resolve()))
  })
})
