import { manual, tiled } from '../core/topology-builders.ts'
import { rectCorners, type Settings } from '../adapters/layout.ts'
import type { WebAdapter } from '../adapters/web-flat.ts'
import type { Tracking } from '../eye/tracking.ts'
import type { Calibration } from '../eye/eye-source.ts'
import { button, dialog, el, input, message, storageSet, toast } from './dom.ts'

export function setupCalibration(tracking: Tracking, settings: Settings, apply: () => void) {
  const panel = dialog('calibration')
  el('open-calibration').onclick = () => {
    const cal = tracking.calibration
    input('hfov').valueAsNumber = cal.hfovDeg
    input('deadband').valueAsNumber = cal.deadbandDeg
    input('cam-x').valueAsNumber = cal.cameraAnchorMm[0]
    input('cam-y').valueAsNumber = cal.cameraAnchorMm[1]
    input('mirror').checked = cal.mirror
    input('center').checked = cal.autoCenter
    input('rotation').value = String(cal.rotation)
    input('mm').value = settings.widthMm ? String(settings.widthMm) : ''
    panel.showModal()
  }
  el('cal-form').onsubmit = e => {
    e.preventDefault()
    const cal: Calibration = {
      gain:tracking.calibration.gain,
      hfovDeg:input('hfov').valueAsNumber, deadbandDeg:input('deadband').valueAsNumber,
      cameraAnchorMm:[input('cam-x').valueAsNumber,input('cam-y').valueAsNumber],
      mirror:input('mirror').checked,autoCenter:input('center').checked,
      rotation:Number(input('rotation').value) as Calibration['rotation']
    }
    settings.widthMm = input('mm').valueAsNumber || 0
    storageSet('calibration',JSON.stringify(cal))
    storageSet('mm',String(settings.widthMm))
    tracking.reset(cal)
    apply()
    panel.close()
    toast('校准已保存')
  }
  el('recenter').onclick = () => {
    tracking.reset()
    panel.close()
    toast('视点中心已重设')
  }
  el('gyro').onclick = () => {
    panel.close()
    void tracking.setMode('gyro')
  }
}

export function setupJson(adapter: WebAdapter, settings: Settings) {
  const panel = dialog('json')
  const code = el<HTMLTextAreaElement>('code')
  const warning = panel.querySelector('.form-error')!
  const show = (data: unknown) => {
    code.value = JSON.stringify(data,null,2)
    warning.textContent = ''
  }
  el('open-json').onclick = () => {
    show(adapter.topology())
    panel.showModal()
  }
  el('dual').onclick = () => {
    const w = el('stage').clientWidth, h = el('stage').clientHeight
    const width = settings.widthMm || 220, height = width*h/w
    const rect = {x:0,y:0,w,h}
    show(tiled([rect,rect],[0,1].map(i=>({
      id:'s'+(i+1),owner:String(i+1),corners:rectCorners((i-1)*width,-height/2,width,height)
    }))))
    warning.textContent = '示例假定两个等大画布。请核对各窗口视口和实测尺寸。'
  }
  button('details').onclick = async () => {
    try {
      show(await adapter.screenDraft(settings.widthMm || 530))
      warning.textContent = '屏幕排列仅供参考。请校准物理角点并核对全屏视口。'
    } catch (err) { warning.textContent = message(err) }
  }
  el('load').onclick = () => input('file').click()
  input('file').onchange = async () => {
    const file = input('file').files?.[0]
    try { if (file) show(manual(await file.text())) }
    catch (err) { warning.textContent = message(err) }
    input('file').value = ''
  }
  el('export').onclick = () => {
    try {
      const data = manual(code.value)
      const url = URL.createObjectURL(new Blob([JSON.stringify(data,null,2)],{type:'application/json'}))
      const a = document.createElement('a')
      a.href = url
      a.download = 'eyecatch-topology.json'
      a.click()
      setTimeout(()=>URL.revokeObjectURL(url),1000)
    } catch (err) { warning.textContent = message(err) }
  }
  el('json-form').onsubmit = e => {
    e.preventDefault()
    try {
      adapter.import(code.value)
      panel.close()
      toast('已应用手动拓扑')
    } catch (err) { warning.textContent = message(err) }
  }
}
