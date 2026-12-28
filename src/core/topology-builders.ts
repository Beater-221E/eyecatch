import { Vector3 } from 'three'
import type { Quad, Surface, Topology, Vec3, Viewport } from './types.ts'

const positive = (n: number) => Number.isFinite(n) && n > 0
const validId = (s: unknown) => typeof s === 'string' && !!s.trim()

/** Validate once, before committing a new revision. No caller-owned arrays are frozen. */
function copySurface(s: Surface): Surface {
  if (!s || !validId(s.id) || (s.owner !== undefined && !validId(s.owner)))
    throw Error('屏幕 id 和窗口 owner 必须是非空字符串')
  const v = s.viewport
  if (!v || !positive(v.w) || !positive(v.h) || !Number.isFinite(v.x) || !Number.isFinite(v.y) || v.x < 0 || v.y < 0)
    throw Error(s.id + ' 的视口无效，宽高必须大于零')
  if (!Array.isArray(s.corners) || s.corners.length !== 4 ||
      !s.corners.every(p => Array.isArray(p) && p.length === 3 && p.every(Number.isFinite)))
    throw Error(s.id + ' 需要四个三维角点')
  const [a, b, c, d] = s.corners.map(p => new Vector3(...p))
  const r = b.sub(a), u = c.sub(a)
  const w = r.length(), h = u.length()
  if (!positive(w) || !positive(h) || Math.abs(r.dot(u)) > 1e-6 * w * h ||
      d.sub(a).sub(r).sub(u).length() > 1e-6 * Math.max(w, h))
    throw Error(s.id + ' 需要共面矩形，顺序为左下、右下、左上、右上')
  if (Math.abs((w / h) / (v.w / v.h) - 1) > 1e-4)
    throw Error(s.id + ' 的物理尺寸与视口宽高比不符')
  const corners = Object.freeze(s.corners.map(p => Object.freeze([...p]))) as unknown as Quad
  const viewport = Object.freeze({ x: v.x, y: v.y, w: v.w, h: v.h })
  return Object.freeze({ id: s.id, corners, viewport, ...(s.owner ? { owner: s.owner } : {}) })
}

export function manual(json: string | unknown, revision?: number): Topology {
  const t = (typeof json === 'string' ? JSON.parse(json) : json) as Topology
  const rev = revision ?? t?.revision
  if (!Number.isSafeInteger(rev) || rev < 0 || !Array.isArray(t?.surfaces) || !t.surfaces.length)
    throw Error('拓扑需要非负整数 revision 和非空 surfaces')
  const surfaces = t.surfaces.map(copySurface)
  if (new Set(surfaces.map(s => s.id)).size !== surfaces.length) throw Error('屏幕 id 不能重复')
  return Object.freeze({ revision: rev, surfaces: Object.freeze(surfaces) })
}

type Tile = { id: string; corners: Quad; owner?: string }
export function tiled(rects: readonly Viewport[], layout: readonly Tile[], revision = 0): Topology {
  if (rects.length !== layout.length) throw Error('每个屏幕都需要一个视口')
  return manual({ revision, surfaces: layout.map((s, i) => ({ ...s, viewport: rects[i] })) })
}

export function flat(w: number, h: number, viewport: Viewport = { x: 0, y: 0, w, h }, revision = 0): Topology {
  if (!positive(w) || !positive(h)) throw Error('物理尺寸必须为正')
  const x = w / 2, y = h / 2
  return tiled([viewport], [{ id: 's1', corners: [[-x,-y,0], [x,-y,0], [-x,y,0], [x,y,0]] }], revision)
}

type Panel = { w: number; h: number; viewport?: Viewport; gapAfterMm?: number }
/** Top to bottom. The upper middle panel stays vertical. An interior angle of
 *  180° is flat. Going down a hinge rotates the down vector by -(180° - angle) about X. */
export function hingeChain(panels: readonly Panel[], angles: readonly number[], revision = 0): Topology {
  if (!panels.length || angles.length !== panels.length - 1 ||
      angles.some(deg => !Number.isFinite(deg) || deg < 0 || deg > 180))
    throw Error('每条铰链需要一个 0–180° 的内角')
  if (panels.some(p => !positive(p.w) || !positive(p.h) || !Number.isFinite(p.gapAfterMm ?? 0) || (p.gapAfterMm ?? 0) < 0))
    throw Error('屏幕尺寸或间隙无效')
  const anchor = Math.floor((panels.length - 1) / 2)
  const tilt = [0]
  for (const deg of angles) tilt.push(tilt.at(-1)! + (180 - deg) * Math.PI / 180)
  const span = panels.map(p => p.h + (p.gapAfterMm ?? 0))
  const sum = (n: number) => span.slice(0, n).reduce((a, b) => a + b, 0)
  const height = sum(span.length)
  const width = Math.max(...panels.map(p => p.w))
  const edges: [number, number][] = []
  edges[anchor] = [height / 2 - sum(anchor), 0]
  function step(i: number, dir: number) {
    const [y, z] = edges[i]
    const k = dir > 0 ? i : i - 1
    const theta = tilt[k] - tilt[anchor]
    const dy = -Math.cos(theta), dz = Math.sin(theta)
    const gap = panels[k].gapAfterMm ?? 0
    // Split a physical crease between the two adjacent planes.
    const next = (tilt[k + 1] ?? tilt[k]) - tilt[anchor]
    edges[i + dir] = [
      y + dir * (panels[k].h * dy + gap * (dy - Math.cos(next)) / 2),
      z + dir * (panels[k].h * dz + gap * (dz + Math.sin(next)) / 2)
    ]
  }
  for (let i = anchor; i > 0; i--) step(i, -1)
  for (let i = anchor; i < panels.length; i++) step(i, 1)
  let top = height
  const surfaces = panels.map(({ w, h, viewport }, i) => {
    const [y, z] = edges[i]
    const theta = tilt[i] - tilt[anchor]
    const bottom: Vec3 = [-w / 2, y - h * Math.cos(theta), z + h * Math.sin(theta)]
    const corners: Quad = [bottom, [w / 2, bottom[1], bottom[2]], [-w / 2, y, z], [w / 2, y, z]]
    const rect = viewport ?? { x: (width - w) / 2, y: Math.max(0,top - h), w, h }
    top -= span[i]
    return { id: 's' + (i + 1), corners, viewport: rect }
  })
  return manual({ revision, surfaces })
}
