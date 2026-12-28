import { createServer, preview } from 'vite'
import { createRelay } from '../../scripts/relay.mjs'

export default async function setup() {
  const options = { host:'127.0.0.1',port:4197,strictPort:true }
  const server = process.env.EYECATCH_PREVIEW === '1'
    ? await preview({preview:options,logLevel:'error'})
    : await (await createServer({server:options,logLevel:'error'})).listen()
  const relay = createRelay(4198)
  return async () => {
    for (const client of relay.clients) client.terminate()
    relay.close()
    await server.close()
  }
}
