import {
  createElement, Activity, Braces, Bug, Camera, ChevronLeft, ChevronRight, CircleHelp,
  Copy, Download, Eye, Focus, Layers, Maximize, Minimize, Mouse, MousePointer2,
  Pause, Play, Ratio, Rotate3D, RotateCcw, SlidersHorizontal, SquareDashed, Waves, X,
  ChevronDown, Music2, UserRound, Palette, Repeat, SkipBack, FileUp
} from 'lucide'

const icons = { activity: Activity, braces: Braces, bug: Bug, camera: Camera, left: ChevronLeft,
  right: ChevronRight, help: CircleHelp, copy: Copy, download: Download, eye: Eye,
  focus: Focus, layers: Layers, expand: Maximize, shrink: Minimize, mouse: Mouse, pointer: MousePointer2,
  pause: Pause, play: Play, ratio: Ratio, gyro: Rotate3D, reset: RotateCcw, sliders: SlidersHorizontal,
  grid: SquareDashed, wave: Waves, x: X, down: ChevronDown, music:Music2, user:UserRound,
  start:SkipBack,repeat:Repeat,palette:Palette,import:FileUp }
export const el = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T
export const input = (id: string) => el<HTMLInputElement>(id)
export const dialog = (id: string) => el<HTMLDialogElement>(id)
export const button = (id: string) => el<HTMLButtonElement>(id)
export function icon(name: keyof typeof icons) {
  const svg = createElement(icons[name])
  svg.setAttribute('width','18')
  svg.setAttribute('height','18')
  svg.setAttribute('stroke-width','1.8')
  svg.setAttribute('aria-hidden','true')
  return svg
}
export function initDom() {
  for(const e of document.querySelectorAll<HTMLElement>('[data-icon]'))
    e.replaceWith(icon(e.dataset.icon as keyof typeof icons))
  for(const e of document.querySelectorAll<HTMLElement>('[data-close]'))
    e.onclick = () => e.closest('dialog')?.close()
  for(const e of document.querySelectorAll('dialog')) e.addEventListener('close',()=>{
    const warning = e.querySelector('.form-error')
    if (warning) warning.textContent = ''
  })
  el('open-help').onclick = () => dialog('help').showModal()
}

export function message(error: unknown) {
  return error instanceof Error ? error.message : String(error)
}
let timeout = 0
export function toast(error: unknown) {
  const target = el('toast')
  const parent = document.querySelector('dialog[open]') ?? document.fullscreenElement ?? document.body
  parent.append(target)
  target.textContent = message(error)
  target.hidden = false
  clearTimeout(timeout)
  timeout = window.setTimeout(()=>target.hidden = true,3500)
}

export function range(id: string, value: number) {
  const slider = input(id)
  slider.value = String(value)
  const pct = (value-Number(slider.min))/(Number(slider.max)-Number(slider.min))*100
  slider.style.setProperty('--pct',pct+'%')
  const unit = ['distance','depth'].includes(id) ? ' mm' : ['smoothing','artist-size','artist-x','artist-y'].includes(id) ? '%' : '°'
  slider.closest('label')!.querySelector('output')!.textContent = id==='gain' ? value.toFixed(1)+'×' : value + unit
}

export function storageGet(key: string) {
  try { return localStorage.getItem('eyecatch.'+key) } catch { return null }
}
export function storageSet(key: string, value: string) {
  try { localStorage.setItem('eyecatch.'+key,value) } catch { toast('浏览器禁止持久保存，当前页仍然生效') }
}
