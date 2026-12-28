import { manual } from '../core/topology-builders.ts'
import type { Topology, Viewport } from '../core/types.ts'
import { buildLayout, type FoldReading, type Settings } from './layout.ts'

export interface HardwareAdapter {
  init(): Promise<void>
  topology(): Topology
  subscribe(cb: (t: Topology) => void): () => void
  camera: null | { hfovDeg: number; mount: [number, number]; widthPx: number; heightPx: number }
  capabilities: { touch: boolean; gyro: boolean; foldable: boolean; multiWindow: boolean }
}

export class SimAdapter implements HardwareAdapter {
  camera: HardwareAdapter['camera'] = null
  capabilities = { touch: false, gyro: false, foldable: false, multiWindow: false }
  private current!: Topology
  private listeners = new Set<(t: Topology) => void>()
  protected settings: Settings
  protected box: Viewport
  protected dpr = 1
  protected folds?: FoldReading
  get hasFoldReading() { return !!this.folds }
  custom = false

  constructor(settings: Settings, box: Viewport) {
    this.settings = settings
    this.box = box
  }
  async init() { this.configure(this.settings) }
  topology() { return this.current }
  subscribe(cb: (t: Topology) => void) {
    this.listeners.add(cb)
    return () => { this.listeners.delete(cb) }
  }
  protected commit(t: Topology) {
    this.current = t
    for (const cb of this.listeners) cb(t)
  }
  configure(settings: Settings, folds?: FoldReading) {
    const next = buildLayout(settings, this.box, (this.current?.revision ?? -1) + 1, this.dpr, folds)
    this.custom = false
    this.settings = settings
    this.folds = folds
    this.commit(next)
  }
  import(data: unknown) {
    const t = manual(data)
    this.custom = true
    this.folds = undefined
    this.commit(manual(t, this.current.revision + 1))
  }
  restore() { this.configure(this.settings) }
  resize(box: Viewport, dpr: number) {
    if (box.w <= 0 || box.h <= 0 || !(dpr > 0)) return
    const b = this.box
    if (b.w === box.w && b.h === box.h && b.x === box.x && b.y === box.y && dpr === this.dpr) return
    let folds = this.folds
    if (folds?.creases) {
      // Preserve the measured fractions until the host supplies its new crease rectangles.
      const edge = (y: number) => box.y + Math.round((y-b.y)*box.h/b.h*dpr)/dpr
      folds = { angles:folds.angles, creases:folds.creases.map(c=>({
        x:box.x, w:box.w, y:edge(c.y), h:edge(c.y+c.h)-edge(c.y)
      })) }
    }
    const next = this.custom ? undefined : buildLayout(this.settings,box,(this.current?.revision ?? -1)+1,dpr,folds)
    this.box = box
    this.dpr = dpr
    this.folds = folds
    if (next) this.commit(next)
  }
}
