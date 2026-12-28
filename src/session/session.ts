import { Election } from './leader.ts'
import { isBackground, isProfile, type Background, type RenderProfile } from '../scene/render-profile.ts'
import { advance, speeds } from '../scene/playback.ts'
import { isPosition, type Position } from '../scene/position.ts'
import type { Topology, Vec3 } from '../core/types.ts'
import { add, clamp, scale, subtract } from '../eye/eye-source.ts'

export interface StageSettings {
  model?: 'hbs'|'vrm'
  cel?: boolean
  background?: Background
  profile?: RenderProfile
  rate?: number
  repeat?: boolean
  duration?: number
  turn?: number
  position?: Position
  motion: number
  depth: number
  size: number
}
export interface Frame {
  eye: Vec3
  t: number
  sceneId: number
  topologyRevision: number
  paused: boolean
  stage?: StageSettings
}
interface Packet {
  id: string
  visible: boolean
  type: 'join' | 'beat' | 'leave' | 'frame' | 'layout'
  frame?: Frame
  topology?: Topology
}
export function isFrame(f: Frame | undefined): f is Frame {
  return !!f && Array.isArray(f.eye) && f.eye.length === 3 &&
    f.eye.every(v=>Number.isFinite(v) && Math.abs(v)<10000) &&
    Number.isFinite(f.t) && f.t >= 0 && Number.isSafeInteger(f.sceneId) &&
    typeof f.paused === 'boolean' && Number.isSafeInteger(f.topologyRevision) &&
    (f.stage === undefined || !!f.stage &&
      (f.stage.model === undefined || f.stage.model === 'vrm' || f.stage.model === 'hbs') &&
      (f.stage.cel === undefined || typeof f.stage.cel === 'boolean') &&
      (f.stage.background === undefined || isBackground(f.stage.background)) &&
      (f.stage.profile === undefined || isProfile(f.stage.profile)) &&
      (f.stage.rate === undefined || speeds.includes(f.stage.rate)) &&
      (f.stage.repeat === undefined || typeof f.stage.repeat==='boolean') &&
      (f.stage.duration === undefined || Number.isSafeInteger(f.stage.duration) && f.stage.duration>=0) &&
      (f.stage.turn === undefined || Number.isFinite(f.stage.turn) && Math.abs(f.stage.turn) <= 180) &&
      (f.stage.position === undefined || isPosition(f.stage.position)) &&
      Number.isInteger(f.stage.motion) && f.stage.motion >= 0 && f.stage.motion <= (f.stage.model===undefined && f.stage.duration!==undefined ? 255 : 4) &&
      Number.isFinite(f.stage.depth) && f.stage.depth >= -70 && f.stage.depth <= 60 &&
      Number.isFinite(f.stage.size) && f.stage.size >= .65 && f.stage.size <= (f.stage.model === 'hbs' || f.stage.duration!==undefined ? 3.6 : 1.45))
}

/** Animate on the local monotonic clock. Bound extrapolation when updates stop. */
export class Playback {
  private last?: Frame
  private received = 0
  private velocity: Vec3 = [0,0,0]
  private correction = 0
  push(frame: Frame, now: number) {
    const dt = now-this.received
    const prev = this.last
    const before = this.at(now)
    this.correction = before && !frame.stage && !frame.paused && !prev?.paused && Math.abs(before.t-frame.t) < 200
      ? (before.t-frame.t)*.8 : 0
    this.velocity = prev && dt > 5 && dt < 220
      ? scale(subtract(frame.eye,prev.eye),1/dt) : [0,0,0]
    this.last = frame
    this.received = now
  }
  at(now: number): Frame | undefined {
    if (!this.last) return
    const age = clamp(now-this.received,0,720)
    const lead = Math.min(age,70,24/Math.max(.001,Math.hypot(...this.velocity)))
    const {stage,t,paused}=this.last
    return { ...this.last, t:paused ? t : advance(t+this.correction,age,stage?.duration??0,stage?.rate??1,stage?.repeat??true),
      eye:add(this.last.eye,scale(this.velocity,lead)) }
  }
}

export class Session {
  // Earlier participants win ties. The random suffix distinguishes simultaneous starts.
  readonly id = Date.now()+'-'+Math.random().toString(36).slice(2)
  private election = new Election()
  private channel?: BroadcastChannel
  private socket?: WebSocket
  private timer: number
  private retry?: number
  private sent = -Infinity
  private playback = new Playback()
  private leaderId?: string
  private lastCount = 0
  private lastRemote?: Frame
  private takeover = -Infinity
  private layout?: Topology
  private closed = false
  onLayout = (_t?: Topology) => {}
  onError = (_e: string) => {}
  onChange = () => {}
  get isLeader() { return this.leaderId === this.id }
  get count() { return this.election.size }

  constructor(name: string, relay?: string) {
    if (!/^[\p{L}0-9_-]{1,48}$/u.test(name)) throw Error('会话名请使用 1–48 个字母、汉字、数字、下划线或短横线')
    if (relay) {
      const url = new URL(relay)
      if (!['wss:','ws:'].includes(url.protocol)) throw Error('中继地址需要使用 ws 或 wss')
      url.searchParams.set('room',name)
      const open = () => {
        const socket = new WebSocket(url)
        this.socket = socket
        socket.onopen = () => this.send('join')
        socket.onmessage = e => {
          try { this.receive(JSON.parse(e.data)) } catch { /* ignore malformed packets */ }
        }
        socket.onclose = () => {
          if (!this.closed) {
            this.onError('中继已断开，正在重连')
            this.retry = window.setTimeout(open,2000)
          }
        }
      }
      open()
    } else {
      if (!('BroadcastChannel' in window)) throw Error('当前浏览器不支持同机窗口同步')
      this.channel = new BroadcastChannel('eyecatch-v1-'+name)
      this.channel.onmessage = e => this.receive(e.data)
    }
    this.elect()
    this.send('join')
    this.timer = window.setInterval(this.beat,180)
    document.addEventListener('visibilitychange',this.beat)
    window.addEventListener('pagehide',this.leave)
    window.addEventListener('pageshow',this.beat)
  }
  private elect() {
    const now = performance.now()
    this.election.seen(this.id,!document.hidden,now)
    const id = this.election.leader(now)
    const changed = this.leaderId !== id
    if (changed) {
      this.playback = new Playback()
      this.leaderId = id
      if (this.isLeader && this.lastRemote) this.takeover = now
    }
    if (changed || this.lastCount !== this.count) {
      this.lastCount = this.count
      this.onChange()
    }
  }
  private beat = () => { this.elect(); this.send('beat') }
  private leave = () => this.send('leave')
  private send(type: Packet['type'], fields: Partial<Packet> = {}) {
    const packet: Packet = { id:this.id, visible:!document.hidden, type, ...fields }
    this.channel?.postMessage(packet)
    if (this.socket?.readyState === WebSocket.OPEN && this.socket.bufferedAmount < 65536)
      this.socket.send(JSON.stringify(packet))
  }
  private receive(p: Packet) {
    if (!p || p.id === this.id || typeof p.id !== 'string' || typeof p.visible !== 'boolean') return
    const now = performance.now()
    if (p.type === 'leave') this.election.leave(p.id)
    else this.election.seen(p.id,p.visible,now)
    this.elect()
    if (p.type === 'join') {
      this.send('beat')
      if (this.isLeader && this.layout) this.send('layout',{topology:this.layout})
    }
    if (p.id !== this.leaderId) return
    if (p.type === 'frame' && isFrame(p.frame)) this.playback.push(p.frame,now)
    if (p.type === 'layout') {
      try { this.onLayout(p.topology); this.layout = p.topology }
      catch { this.onError('收到的拓扑无效') }
    }
  }
  setLayout(t?: Topology) {
    if (this.layout === t) return
    this.layout = t
    if (this.isLeader) this.send('layout',{topology:t})
  }
  frame(local: Frame, now: number) {
    this.elect()
    if (!this.isLeader) {
      this.lastRemote = this.playback.at(now) ?? this.lastRemote
      return this.lastRemote ?? local
    }
    if (this.lastRemote) {
      const k = clamp((now-this.takeover)/450,0,1)
      local = {...local,eye:add(scale(this.lastRemote.eye,1-k),scale(local.eye,k))}
      if (k === 1) this.lastRemote = undefined
    }
    if (now-this.sent >= 1000/45) {
      this.send('frame',{frame:local})
      this.sent = now
    }
    return local
  }
  close() {
    this.closed = true
    this.leave()
    this.channel?.close()
    this.socket?.close()
    clearInterval(this.timer)
    clearTimeout(this.retry)
    window.removeEventListener('pagehide',this.leave)
    window.removeEventListener('pageshow',this.beat)
    document.removeEventListener('visibilitychange',this.beat)
  }
}
