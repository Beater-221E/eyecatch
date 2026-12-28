import { flat, hingeChain, tiled } from '../core/topology-builders.ts'
import type { Quad, Topology, Vec3, Viewport } from '../core/types.ts'

export type Layout = 'flat' | 'hinge2' | 'hinge3' | 'grid'
export interface Settings {
  layout: Layout
  count: number
  angles: number[]
  widthMm: number
}
export const defaults: Settings = { layout: 'flat', count: 4, angles: [116, 116], widthMm: 0 }

export function fromQuery(query: URLSearchParams): Settings {
  const name = query.get('topo') ?? ''
  const grid = /^grid(\d+|N)?$/i.exec(name)
  const angles = [query.get('angle'), query.get('angle2')].map(v =>
    v && Number(v) >= 0 && Number(v) <= 180 ? Number(v) : 116)
  return {
    layout: grid ? 'grid' : name === 'hinge2' || name === 'hinge3' ? name : 'flat',
    count: Math.min(4096, Math.max(1, Number(grid?.[1]) || 4)),
    angles, widthMm: Math.max(0, Number(query.get('mm')) || 0)
  }
}

export function rectCorners(x: number, y: number, w: number, h: number): Quad {
  return [[x,y,0], [x+w,y,0], [x,y+h,0], [x+w,y+h,0]]
}

/** Round shared edges (never individual widths) to drawing-buffer pixels. */
function edge(start: number, length: number, i: number, n: number, dpr: number) {
  return start + Math.round(i * Math.round(length * dpr) / n) / dpr
}

/** Any final short row fills its entire width. */
export function gridN(count: number, box: Viewport, mmPerPx: number, revision = 0, dpr = 1) {
  if (!Number.isSafeInteger(count) || count <= 0) throw Error('拼接数量必须为正整数')
  const columns = Math.min(count, Math.ceil(Math.sqrt(count)))
  const rows = Math.ceil(count / columns)
  const rects = Array.from({ length: count }, (_, i) => {
    const row = Math.floor(i / columns), col = i % columns
    const cells = Math.min(columns, count - row * columns)
    const x = edge(box.x, box.w, col, cells, dpr)
    const y = edge(box.y, box.h, row, rows, dpr)
    return { x, y, w: edge(box.x, box.w, col+1, cells, dpr)-x, h: edge(box.y, box.h, row+1, rows, dpr)-y }
  })
  return tiled(rects, rects.map(({ x, y, w, h }, i) => ({
    id: 's' + (i + 1),
    corners: rectCorners((x-box.x-box.w/2)*mmPerPx, (y-box.y-box.h/2)*mmPerPx, w*mmPerPx, h*mmPerPx)
  })), revision)
}

export interface FoldReading {
  angles: number[]
  /** Horizontal, bottom-left CSS rectangles in canvas coordinates, ordered top to bottom. */
  creases?: Viewport[]
}

export function buildLayout(s: Settings, box: Viewport, revision: number, dpr = 1, folds?: FoldReading): Topology {
  const scale = s.widthMm > 0 ? s.widthMm / box.w : Math.max(280 / box.h, 400 / box.w)
  if (s.layout === 'flat' && !folds) return flat(box.w * scale, box.h * scale, box, revision)
  if (s.layout === 'grid' && !folds) return gridN(s.count, box, scale, revision, dpr)
  const angles = folds?.angles ?? s.angles.slice(0, s.layout === 'hinge2' ? 1 : 2)
  const n = angles.length + 1
  if (folds?.creases && folds.creases.length !== angles.length) throw Error('折痕和折角数量不匹配')
  let top = box.y + box.h
  const panels = Array.from({ length: n }, (_, i) => {
    const crease = folds?.creases?.[i]
    if (crease && !(crease.x <= box.x && crease.x+crease.w >= box.x+box.w - 1e-6))
      throw Error('折痕需要水平贯穿画布，其他形状请使用手动拓扑')
    const gap = crease?.h ?? 0
    const y = crease ? crease.y + gap : edge(box.y, box.h, n - i - 1, n, dpr)
    if (y < box.y || y >= top || gap < 0 || y - gap < box.y) throw Error('画布过小或折痕超出视口')
    const viewport = { x: box.x, y, w: box.w, h: top - y }
    top = y - gap
    return { viewport, w: box.w * scale, h: viewport.h * scale, gapAfterMm: gap * scale }
  })
  return hingeChain(panels, angles, revision)
}

/** Use the common visible half-space and the bisector of a pair of panels. */
export function viewingCenter(topology: Topology, distance: number): Vec3 {
  let sy = 0, sz = 0
  for (const { corners: [a,,c] } of topology.surfaces) {
    sy += a[2] - c[2]
    sz += c[1] - a[1]
  }
  const angle = Math.atan2(sy, Math.max(0, sz))
  return [0, Math.sin(angle) * distance, Math.cos(angle) * distance]
}
