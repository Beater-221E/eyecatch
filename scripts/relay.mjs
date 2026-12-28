import { WebSocketServer, WebSocket } from 'ws'

export function createRelay(port, host = '127.0.0.1') {
  const server = new WebSocketServer({ host, port, maxPayload: 256 * 1024 })
  server.on('connection', (socket, request) => {
    const room = new URLSearchParams(request.url.split('?')[1]).get('room')
    if (!room || !/^[\p{L}0-9_-]{1,48}$/u.test(room)) return socket.close(1008)
    socket.room = room
    socket.on('error', () => socket.terminate())
    socket.on('message', (message, binary) => {
      if (binary) return
      for (const peer of server.clients) {
        if (peer !== socket && peer.room === room && peer.readyState === WebSocket.OPEN && peer.bufferedAmount < 65536)
          peer.send(message,{ binary:false })
      }
    })
  })
  return server
}

if (import.meta.main) {
  const port = Number(process.env.PORT ?? 8787)
  const host = process.env.HOST ?? '127.0.0.1'
  createRelay(port,host).on('listening', () => console.log('EyeCatch relay ws://'+host+':'+port))
}
