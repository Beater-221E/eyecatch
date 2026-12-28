/** World space is right-handed in mm. Viewport coordinates are bottom-left CSS pixels. */
export type Vec3 = readonly [number, number, number]
export type Quad = readonly [Vec3, Vec3, Vec3, Vec3] // lower left, lower right, upper left, upper right
export type Viewport = Readonly<{ x: number; y: number; w: number; h: number }>
export interface Surface {
  readonly id: string
  readonly corners: Quad
  readonly viewport: Viewport
  readonly owner?: string
}
export interface Topology {
  readonly revision: number
  readonly surfaces: readonly Surface[]
}
export interface EyeSample {
  p: Vec3
  confidence: number
  tMs: number
  source: 'camera' | 'pointer' | 'gyro' | 'auto'
}
