// Reuse Three's pinned, zlib-licensed Ammo build. Supply the binary ourselves
// so Emscripten never needs Node globals, filesystem shims or a CDN.
import {readFileSync} from 'node:fs'
const file=ext=>new URL(import.meta.resolve('three/addons/libs/ammo.wasm.'+ext))
export const glue='const process=undefined;\n'+readFileSync(file('js'),'utf8')+'\nexport default Ammo;\n'
export const wasm=readFileSync(file('wasm'))

export async function nodeAmmo() {
  const {default:factory}=await import('data:text/javascript;base64,'+Buffer.from(glue).toString('base64'))
  return factory.call({},{wasmBinary:wasm})
}
