import sharp from 'sharp'

// The two source packages use different layouts. Read the channels as data,
// never execute MMD effects or blend packed alpha into the other channels.
const channels = {
  EarPiece:   ['1r','1a','0a'],
  HeadACC:    ['0r','1g','1r'],
  Leggings:   ['0r','1b'],
  Shirt:      ['0r','1r'],
  ShirtACC:   ['1r','1a','0a'],
  ShoesZip:   ['0g','1r','0r'],
  Skirt:      ['0r','1b'],
  SkirtLoops: ['0r','0g'],
  SkirtMetal: ['0g','1r','0r'],
  Sleeves:    ['0r','1a','1r'],
  SleevesACC: ['0g',null,'0r'],
  Tie2:       ['0g',null,'0r']
}

async function ormMap(name,sd) {
  const layout = name.startsWith('Hair') ? ['0r','0a'] : channels[name]
  if (!layout) return
  const planes = []
  let width, height
  for (const i of new Set(layout.filter(Boolean).map(entry=>entry[0]))) {
    const png = sd('HBS Hatsune Miku V6/texture/'+name+'_pack'+i+'.png')
    const {data,info} = await sharp(png).ensureAlpha().raw().toBuffer({resolveWithObject:true})
    if (info.channels !== 4 || width && (info.width !== width || info.height !== height))
      throw Error('Unexpected packed map for '+name)
    width = info.width
    height = info.height
    planes[i] = data
  }
  const rgb = Buffer.alloc(width*height*3)
  for (let channel=0;channel<3;channel++) {
    const source = layout[channel]
    if (!source) {
      if (channel===1) for (let j=1;j<rgb.length;j+=3) rgb[j]=140
      continue
    }
    const plane = planes[source[0]]
    const offset = 'rgba'.indexOf(source[1])
    for (let j=channel,k=offset;j<rgb.length;j+=3,k+=4) rgb[j] = plane[k]
  }
  return sharp(rgb,{raw:{width,height,channels:3}})
    .resize({width:1024,withoutEnlargement:true}).png({compressionLevel:5}).toBuffer()
}

export async function createMaterials(model,{source,sd,ray},addTexture) {
  sharp.cache(false)
  const maps = new Map()
  const materials = []
  for (const part of model.materials) {
    const path = model.textures[part.textureIndex]
    const name = path?.split('/').pop().split('_')[0]
    const pbr = {baseColorFactor:part.diffuse,metallicFactor:0,roughnessFactor:.64}
    const material = {name:part.name,pbrMetallicRoughness:pbr,doubleSided:!!(part.flag&1)}
    materials.push(material)
    if (!name) continue
    if (!maps.has(name)) {
      const jpg = path.endsWith('.jpg')
      const size = name.startsWith('Hair') ? 1024 : 2048
      const albedo = sharp(source(path)).resize({width:size,withoutEnlargement:true})
      const bytes = await (jpg ? albedo.jpeg({quality:94,chromaSubsampling:'4:4:4'}) : albedo.png()).toBuffer()
      const color = addTexture(bytes,name+'-color',jpg ? 'image/jpeg' : 'image/png')
      const orm = await ormMap(name,sd)
      const packed = orm && addTexture(orm,name+'-orm')
      const dir = '[RAY] Material Maps/'+name+'/'+name
      const normalSource = ray(dir+'_normal.png',true)
      let normal, glow
      if (normalSource) {
        const normalBytes = await sharp(normalSource).removeAlpha()
          .resize({width:1024,withoutEnlargement:true}).png({compressionLevel:5}).toBuffer()
        normal = addTexture(normalBytes,name+'-normal')
      }
      const emissive = ray(name==='Base' ? '[RAY] Material Maps/maps/Base_Emissive.png' : dir+'_emissive.png',true)
      if (emissive) {
        glow = addTexture(await sharp(emissive).removeAlpha()
          .resize({width:1024,withoutEnlargement:true}).png().toBuffer(),name+'-emissive')
      }
      maps.set(name,{color,packed,normal,glow})
    }
    const {color,packed,normal,glow} = maps.get(name)
    pbr.baseColorTexture = color
    if (name==='Face' || name==='HeadACC') {
      material.alphaMode = 'MASK'
      material.alphaCutoff = .42
    }
    if (packed) {
      pbr.metallicRoughnessTexture = packed
      pbr.roughnessFactor = 1
      pbr.metallicFactor = 1
      material.occlusionTexture = {...packed,strength:.7}
    }
    if (normal) material.normalTexture = {...normal,scale:name.startsWith('Hair') ? .62 : .85}
    if (glow) {
      material.emissiveTexture = glow
      material.emissiveFactor = [1,1,1]
    }
    if (name==='Face') {
      material.emissiveTexture = color
      material.emissiveFactor = [.23,.23,.23]
    }
  }
  return materials
}
