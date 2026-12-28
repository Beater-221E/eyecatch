import type {Preferences} from './bridge.ts'
import {rates} from './cadence.ts'
import {savedPositions,savedTuning} from './layout.ts'
import {defaultViewer,savedViewer} from './viewer.ts'
import type {Position} from '../scene/position.ts'
import {defaultProfile,isBackground,isProfile,parseProfile,sameProfile} from '../scene/render-profile.ts'
import {sceneNames} from '../scene/world.ts'
import {speeds} from '../scene/playback.ts'
import {cameraGain,defaultCalibration} from '../eye/eye-source.ts'

export function flatPoint(p:unknown):p is Position {
  if(!p || typeof p!=='object') return false
  const {x,y}=p as Position
  return [x,y].every(n=>Number.isFinite(n) && Math.abs(n)<100000)
}

// Side-by-side 2.0 installations still need their v1 settings intact.
export const storageKey='desktop.preferences.2'
const defaults:Preferences={scene:3,model:'hbs',view:'auto',layout:'each',target:'',positions:{},tuning:{},viewer:defaultViewer,fps:30,quality:'balanced',
  smart:true,smoothing:66,gain:defaultCalibration.gain,deadband:defaultCalibration.deadbandDeg,hfov:defaultCalibration.hfovDeg,
  size:2.6,turn:0,depth:12,background:'gallery',profile:defaultProfile(),motion:0,repeat:true,rate:1}
export function preferences() {
  try {
    const obj=JSON.parse(localStorage.getItem(storageKey)??localStorage.getItem('desktop.preferences.1')??'null')
    const legacy=obj?.profile?.version===1
    if(legacy) {
      obj.background=obj.background??obj.profile.background??defaults.background
      obj.profile=parseProfile(JSON.stringify(obj.profile))
    }
    if(obj && isBackground(obj.background) && Number.isInteger(obj.scene) && sceneNames[obj.scene] && isProfile(obj.profile) &&
       typeof obj.model==='string' && /^(hbs|dance|vrm|file|model-[\w-]+)$/.test(obj.model) && ['span','each','single'].includes(obj.layout) &&
       ['auto','fixed'].includes(obj.view) && rates.includes(obj.fps) && speeds.includes(obj.rate) &&
       ['low','balanced','native'].includes(obj.quality) && typeof obj.smart==='boolean' &&
       typeof obj.repeat==='boolean' && Number.isInteger(obj.motion) && typeof obj.target==='string' &&
       obj.turn>=-180 && obj.turn<=180 && obj.depth>=-70 && obj.depth<=60 && obj.size>=.65 && obj.size<=3.6 &&
       obj.smoothing>=0 && obj.smoothing<=100) {
      // A legacy user may have last left the wallpaper on a non-character scene.
      // Defer the one-time upgrade until a character is actually loaded.
      for(const key of ['performanceId','environmentId','presetId']) if(typeof obj[key]!=='string') delete obj[key]
      const firstCharacter=obj.layout==='span' && (!('positions' in obj) || obj.firstCharacter===true)
      const deadband=Number.isFinite(obj.deadband) && obj.deadband>=0 && obj.deadband<=2?obj.deadband:defaults.deadband
      const spanPoint=flatPoint(obj.spanPoint) && typeof obj.spanPoint.id==='string'?obj.spanPoint:undefined
      const hfov=Number.isFinite(obj.hfov) && obj.hfov>=25 && obj.hfov<=140?obj.hfov:defaults.hfov
      const upgradeLook=legacy && !obj.presetId && sameProfile(obj.profile,defaultProfile(false))
      return {...obj,upgradeLook,spanPoint,firstCharacter,deadband,hfov,gain:cameraGain(obj.gain),positions:savedPositions(obj.positions),
        tuning:savedTuning(obj.tuning),viewer:savedViewer(obj.viewer)} as Preferences & {firstCharacter?:boolean,upgradeLook?:boolean}
    }
  } catch { /* a corrupt saved preference must not prevent startup */ }
  return {...structuredClone(defaults),firstCharacter:false}
}
