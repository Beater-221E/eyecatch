/** Portable, data-only appearance. No external effects, files or executable code. */
export const controls = {
  hair: '发丝高光', face: '面部阴影', eyes: '眼睛光泽', outline: '描边',
  exposure: '亮度', warmth: '色温', rim: '轮廓光'
} as const
export type Control = keyof typeof controls
export const keys = Object.keys(controls) as Control[]
export type Background = 'gallery'|'stage'|'plain'
export function isBackground(value:unknown):value is Background {
  return value==='gallery' || value==='stage' || value==='plain'
}

export type RenderProfile = Record<Control,number> & {
  version: 2
  style: 'cel'|'pbr'
}

export function defaultProfile(cel=true): RenderProfile {
  return {version:2,style:cel?'cel':'pbr',
    hair:62,face:55,eyes:60,outline:48,exposure:50,warmth:50,rim:55}
}

export function isProfile(value: unknown): value is RenderProfile {
  if (!value || typeof value!=='object' || Array.isArray(value)) return false
  const p = value as RenderProfile
  return p.version===2 && (p.style==='cel' || p.style==='pbr') &&
    Object.keys(p).length===keys.length+2 &&
    keys.every(k=>Number.isInteger(p[k]) && p[k]>=0 && p[k]<=100)
}

export function parseProfile(data: string): RenderProfile {
  let parsed: unknown
  try { parsed=JSON.parse(data.replace(/^\uFEFF/,'')) }
  catch { throw Error('请导入有效的 JSON 渲染方案') }
  if(parsed && typeof parsed==='object' && 'version' in parsed && parsed.version===1) {
    const {background,...look}=parsed as {version:1,background?:unknown}
    if(background===undefined || isBackground(background)) parsed={...look,version:2}
  }
  if(!isProfile(parsed)) throw Error('需要 EyeCatch 第 1 或第 2 版渲染方案，参数为 0–100 的整数')
  return parsed
}
export function sameProfile(a:RenderProfile,b:RenderProfile) {
  if(a.style!==b.style) return false
  for(const key of keys) if(a[key]!==b[key]) return false
  return true
}
