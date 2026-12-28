import type { WebAdapter } from '../adapters/web-flat.ts'
import { Session } from '../session/session.ts'
import { button, dialog, el, input, message, toast } from './dom.ts'

export class Windows {
  session?: Session
  owner = '1'
  private name = ''
  private relay = ''
  private adapter: WebAdapter
  private changed: () => void
  constructor(adapter: WebAdapter, query: URLSearchParams, changed: () => void) {
    this.adapter = adapter
    this.changed = changed
    const panel = dialog('session')
    const warning = panel.querySelector('.form-error')!
    this.owner = query.get('owner') || '1'
    input('owner').value = this.owner
    const name = query.get('session')
    if (name) {
      input('room').value = name
      try { this.connect() } catch(err) { toast(err) }
    }
    el('open-session').onclick = () => {
      button('disconnect').disabled = !this.session
      input('owner').value = this.owner
      if (this.name) input('room').value = this.name
      input('relay').value = this.relay
      panel.showModal()
    }
    el('session-form').onsubmit = e => {
      e.preventDefault()
      try { this.connect(); panel.close() }
      catch (err) { warning.textContent = message(err) }
    }
    el('disconnect').onclick = () => {
      this.session?.close()
      this.session = undefined
      this.name = this.relay = ''
      this.writeUrl()
      this.update()
      panel.close()
      changed()
    }
    el('new-window').onclick = () => {
      if (!el<HTMLFormElement>('session-form').reportValidity()) return
      try {
        this.connect()
        const url = new URL(location.href)
        const owners = [...new Set(adapter.topology().surfaces.map(s=>s.owner).filter(Boolean))]
        const next = owners[owners.indexOf(this.owner)+1] || String((parseInt(this.owner,10)||1)+1)
        url.searchParams.set('owner',next)
        if (this.relay) throw Error('请在另一设备手动填写同一中继地址和会话名')
        const other = window.open(url,'_blank','popup,width='+innerWidth+',height='+innerHeight)
        if (!other) throw Error('浏览器已阻止弹窗，请允许后重试')
        panel.close()
      } catch(err) { warning.textContent = message(err) }
    }
  }
  private connect() {
    const name = input('room').value.trim(), owner = input('owner').value.trim(), relay = input('relay').value.trim()
    if (!owner) throw Error('请填写窗口编号')
    if (!this.session || this.name !== name || this.relay !== relay) {
      const next = new Session(name,relay)
      this.session?.close()
      this.session = next
      next.onChange = () => this.update()
      next.onError = toast
      next.onLayout = t => t ? this.adapter.import(t) : this.adapter.restore()
      if (this.adapter.custom) next.setLayout(this.adapter.topology())
    }
    this.owner = owner
    this.name = name
    this.relay = relay
    this.writeUrl()
    this.update()
    this.changed()
  }
  private writeUrl() {
    const url = new URL(location.href)
    if (this.session && !this.relay) {
      url.searchParams.set('session',this.name)
      url.searchParams.set('owner',this.owner)
    } else {
      url.searchParams.delete('session')
      url.searchParams.delete('owner')
    }
    history.replaceState(null,'',url)
  }
  update() {
    for (const id of ['prev','next','pause']) button(id).disabled = !!this.session && !this.session.isLeader
    const role = this.session?.isLeader ? '主窗口' : '跟随窗口'
    el('sync-title').textContent = this.session ? role+' · '+this.session.count : '多窗口同步'
    el('open-session').classList.toggle('active',!!this.session)
    el('session-status').textContent = this.session
      ? role+' '+this.owner+'，会话内有 '+this.session.count+' 个窗口' : '尚未加入会话'
  }
}
