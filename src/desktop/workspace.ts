import {fullBodySize,readModel,type Entry,type Host,type Model,type Preferences} from './bridge.ts'
import {changed,compatible,lookup,migrateFolderIds,models,original} from './library.ts'
import {defaultProfile,isBackground,parseProfile,sameProfile} from '../scene/render-profile.ts'
import {concertId,type createWorld} from '../scene/world.ts'
import {localBundle} from '../scene/assets.ts'

async function localFile(item?:Entry) {
  if(!item || !readModel) throw Error('素材已移除，请重新选择')
  return new File([await readModel(item.id)],item.file)
}

export function workspace(world:ReturnType<typeof createWorld>,prefs:Preferences & {firstCharacter?:boolean,upgradeLook?:boolean},
  state:()=>Host,notice:(error:unknown)=>void) {
  const stage=world.concert
  const entry=(kind:Entry['kind'],id?:string)=>lookup(state(),kind,id)
  function choices() {
    if(prefs.model==='dance') return ['ビビデバ']
    return stage.player?.choices??[]
  }
  function clipIndex() {return prefs.model==='dance' && prefs.motion>=0?0:prefs.motion}
  async function legacyFile(name:string) {
    if(state().catalog || !state().dance || !readModel) throw Error('缺少旧版舞蹈素材')
    return new File([await readModel(name)],name)
  }
  async function model(source:Model,restore=false) {
    const {loadPerformer}=await import('../scene/performer.ts')
    const first=!stage.player
    const previousDefault=sameProfile(prefs.profile,defaultProfile(!!stage.player?.cel || first))
    const item=entry('model',source)
    const alias=original(item)
    const input=item?(alias==='hbs'?'hbs':await localFile(item)):
      state().catalog?undefined:source==='dance'?await legacyFile('hbs-v6.zip'):
      source==='hbs'||source==='vrm'?source:undefined
    if(!input) throw Error('未找到角色文件夹')
    const player=await loadPerformer(input,alias==='hbs'?async()=>{
      const bundle=await localBundle(await localFile(item),['glb'])
      return bundle.data
    }:readModel)
    let motion=restore?prefs.motion:player.format==='vrma'?3:0
    const selected=entry('motion',prefs.performanceId)
    let linked:string|undefined
    if(source==='dance') {
      if(player.format!=='vmd') {player.dispose();throw Error('需要原始 PMX 模型包')}
      try {await player.loadMotion(await legacyFile('bibideba.vmd'))}
      catch(e) {player.dispose();throw e}
    } else if(player.format && prefs.performanceId) {
      if(selected && compatible(selected,player.format)) {
        try {
          await player.loadMotion(await localFile(selected))
          linked=selected.id
          if(!restore) motion=player.choices.length-1
        } catch(e) {motion=-1;notice(e)}
      } else {
        motion=-1
        notice('上次的动作不可用，已切换到静立')
      }
    }
    stage.replace(player)
    if(prefs.firstCharacter) {prefs.layout='each';prefs.firstCharacter=false}
    prefs.scene=concertId
    prefs.model=source
    prefs.performanceId=linked
    // Older PMX players had only the original material. Upgrade untouched defaults once.
    if(prefs.upgradeLook && player.cel?.generic) prefs.profile=defaultProfile()
    delete prefs.upgradeLook
    if(!restore) {
      if(!prefs.presetId && previousDefault) prefs.profile=defaultProfile(!!player.cel)
      prefs.size=source==='hbs'||alias==='hbs'?2.6:fullBodySize(source,linked)
      prefs.turn=0
      if(source==='dance') {prefs.repeat=true;prefs.rate=1}
    }
    prefs.motion=motion===-1 || choices()[motion]?motion:choices().length?0:-1
    if(first) await restoreScene()
  }
  function detachPerformance() {
    if(!prefs.performanceId) return
    prefs.performanceId=undefined
    if(stage.player?.format) stage.player.clearMotion()
  }
  async function performance(value:string) {
    const player=stage.player
    if(!player) throw Error('请先选择模型')
    if(value==='still') {detachPerformance();prefs.motion=-1;return}
    const item=entry('motion',value)
    if(item) {
      if(player.source==='hbs' || !player.format || !compatible(item,player.format))
        throw Error('此模型不支持所选的动作格式')
      const initial=!player.choices.length
      await player.loadMotion(await localFile(item))
      prefs.performanceId=item.id
      prefs.motion=choices().length-1
      if(initial && prefs.size===1) prefs.size=fullBodySize(prefs.model,item.id)
      return
    }
    const i=Number(value)
    if(!Number.isInteger(i) || !choices()[i]) throw Error('未找到可用片段')
    if(prefs.performanceId && i!==choices().length-1) detachPerformance()
    prefs.motion=i
  }
  async function environment(id:string) {
    if(isBackground(id)) {
      if(world.extraEnvironment) await world.setEnvironment()
      prefs.environmentId=undefined
      prefs.background=id
    } else {
      await world.setEnvironment(await localFile(entry('scene',id)))
      prefs.environmentId=id
    }
  }
  async function preset(id:string) {
    if(id==='default') {
      prefs.profile=defaultProfile(!!stage.player?.cel)
      prefs.presetId=undefined
      return
    }
    const bundle=await localBundle(await localFile(entry('preset',id)),['json'])
    if(bundle.data.byteLength>65536) throw Error('渲染方案不能超过 64 KB')
    prefs.profile=parseProfile(new TextDecoder().decode(bundle.data))
    prefs.presetId=id
  }
  async function restore() {
    await migrateFolderIds(state(),prefs)
    if(prefs.scene!==concertId) return
    if(prefs.model==='file') notice('请用「导入文件夹」重新添加之前单独导入的角色。')
    const options=models(state()).map(([id])=>id)
    for(const source of new Set([prefs.model,...options])) {
      if(!options.includes(source)) continue
      try {await model(source,source===prefs.model);break}
      catch(e) {notice(e)}
    }
    if(!stage.player) prefs.scene=0
  }
  async function restoreScene() {
    if(prefs.environmentId) {
      try {await environment(prefs.environmentId)}
      catch(e) {prefs.environmentId=undefined;notice(e)}
    }
    if(prefs.presetId) {
      try {await preset(prefs.presetId)}
      catch(e) {prefs.presetId=undefined;notice(e)}
    }
  }
  async function sync(previous:Host) {
    const current=state()
    const different=(id?:string)=>changed(previous,current,id)
    // A bad replacement must not suppress other assets from the same scan.
    let replaced=false
    if(different(prefs.model)) {
      if(entry('model',prefs.model)) {
        try {await model(prefs.model,true);replaced=true}
        catch(e) {notice(e)}
      } else notice('模型已移出素材库，本次继续显示。请重新选择模型。')
    }
    if(!replaced && different(prefs.performanceId) && prefs.performanceId) {
      if(!entry('motion',prefs.performanceId)) {
        detachPerformance()
        prefs.motion=-1
        notice('动作已移除，角色恢复静立')
      } else {
        try {await performance(prefs.performanceId)}
        catch(e) {notice(e)}
      }
    }
    if(different(prefs.environmentId) && prefs.environmentId) {
      try {await environment(entry('scene',prefs.environmentId)?prefs.environmentId:prefs.background)}
      catch(e) {notice(e)}
    }
    if(different(prefs.presetId) && prefs.presetId) {
      if(entry('preset',prefs.presetId)) {
        try {await preset(prefs.presetId)}
        catch(e) {notice(e)}
      } else prefs.presetId=undefined
    }
    return replaced
  }
  return {model,performance,environment,preset,restore,sync,choices,clipIndex}
}
