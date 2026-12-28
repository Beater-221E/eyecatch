import { tiled } from '../core/topology-builders.ts'
import { rectCorners, type FoldReading, type Settings } from './layout.ts'
import { SimAdapter } from './sim.ts'

type ScreenRect = { left: number; top: number; width: number; height: number }
type DetailedWindow = Window & { getScreenDetails?: () => Promise<{ screens: ScreenRect[] }> }

export class WebAdapter extends SimAdapter {
  private root: HTMLElement
  private insets: HTMLElement
  private onSize: (w: number, h: number, dpr: number) => void
  private onError: (error: unknown) => void
  private quality = 1
  private portrait = false
  private observer = new ResizeObserver(() => this.measure())
  private abort = new AbortController()

  constructor(settings: Settings, root: HTMLElement, onSize: WebAdapter['onSize'], onError: WebAdapter['onError']) {
    super(settings, { x: 0, y: 0, w: 1, h: 1 })
    this.root = root
    this.onSize = onSize
    this.onError = onError
    this.insets = document.createElement('div')
    this.insets.className = 'safe-area'
    root.append(this.insets)
    this.capabilities = {
      touch: navigator.maxTouchPoints > 0,
      gyro: 'DeviceOrientationEvent' in window,
      foldable: 'segments' in (window.visualViewport ?? {}),
      multiWindow: 'BroadcastChannel' in window
    }
  }

  override async init() {
    const options = { signal: this.abort.signal }
    this.measure()
    if (!this.topology()) await super.init()
    this.observer.observe(this.root)
    window.addEventListener('resize', this.measure, options)
    window.visualViewport?.addEventListener('resize', this.measure, options)
    screen.orientation?.addEventListener('change', this.measure, options)
    window.addEventListener('eyecatch:fold', e => {
      try {
        const data = (e as CustomEvent<FoldReading>).detail
        if (!Array.isArray(data.angles)) throw Error('缺少折角')
        this.configure(this.settings, structuredClone(data))
        this.capabilities.foldable = true
      } catch (err) { this.onError(err) }
    }, options)
  }
  dispose() {
    this.observer.disconnect()
    this.abort.abort()
    this.insets.remove()
  }
  setQuality(scale: number, portrait = this.portrait) {
    this.quality = scale
    this.portrait = portrait
    this.measure()
  }
  measure = () => {
    const w = this.root.clientWidth, h = this.root.clientHeight
    if (!w || !h) return
    // Give fine anime outlines more samples in small previews. Do not force
    // extra resolution on large displays or change calibrated manual tiles.
    const target = this.portrait && !this.custom ? Math.sqrt(1_350_000/(w*h)) : 1
    const dpr = Math.min(Math.max(window.devicePixelRatio || 1,target),2) * this.quality
    const css = getComputedStyle(this.insets)
    const inset = (s: string) => Math.ceil(parseFloat(s) * dpr)
    const x = inset(css.paddingLeft), y = inset(css.paddingBottom)
    const width = Math.floor(w * dpr) - x - inset(css.paddingRight)
    const height = Math.floor(h * dpr) - y - inset(css.paddingTop)
    this.onSize(w, h, dpr)
    try { this.resize({ x: x/dpr, y: y/dpr, w: width/dpr, h: height/dpr }, dpr) }
    catch (err) { this.onError(err) }
  }

  /** Permission is requested only on a user's explicit click. Treat as a calibration draft. */
  async screenDraft(widthMm: number) {
    const details = await (window as DetailedWindow).getScreenDetails?.()
    if (!details) throw Error('浏览器不支持读取屏幕排列，请手动填写 JSON')
    const screens = details.screens.slice().sort((a,b) => a.left - b.left || a.top - b.top)
    const left = Math.min(...screens.map(r => r.left)), right = Math.max(...screens.map(r => r.left + r.width))
    const top = Math.min(...screens.map(r => r.top)), bottom = Math.max(...screens.map(r => r.top + r.height))
    const scale = widthMm / screens[0].width
    return tiled(screens.map(r => ({ x: 0, y: 0, w: r.width, h: r.height })),
      screens.map((r,i) => ({
        id: 's' + (i+1), owner: String(i+1),
        corners: rectCorners((r.left-(left+right)/2)*scale, ((bottom+top)/2-r.top-r.height)*scale,
          r.width*scale, r.height*scale)
      })))
  }
}
