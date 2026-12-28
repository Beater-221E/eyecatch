import { Matrix4, Vector3, type PerspectiveCamera } from 'three'
import type { Quad, Vec3 } from './types.ts'

/** Precompute the screen's orthonormal basis once per immutable surface. */
export function preparePlane([pa, pb, pc]: Quad) {
  const a = new Vector3(...pa)
  const r = new Vector3(...pb).sub(a), u = new Vector3(...pc).sub(a)
  const width = r.length(), height = u.length()
  r.normalize()
  u.normalize()
  const n = new Vector3().crossVectors(r, u).normalize()
  return { a, r, u, n, width, height, basis: new Matrix4().makeBasis(r, u, n) }
}

/** Kooima generalized perspective. A screen behind the eye has no visible front. */
export function setOffAxisProjection(
  camera: PerspectiveCamera, quad: Quad, eye: Vec3, near = 2, far = 5000,
  plane = preparePlane(quad)
): boolean {
  const { a, r, u, n, width, height, basis } = plane
  const v = new Vector3(...eye).sub(a)
  const d = n.dot(v)
  if (!(d > 1e-6 && width > 0 && height > 0 && far > near && near > 0) ||
      ![d, width, height, far].every(Number.isFinite)) return false
  near = Math.min(near, d / 2)
  const scale = near / d
  const left = -r.dot(v) * scale, bottom = -u.dot(v) * scale
  camera.near = near
  camera.far = far
  camera.position.set(...eye)
  camera.quaternion.setFromRotationMatrix(basis)
  camera.updateMatrixWorld(true)
  camera.projectionMatrix.makePerspective(left, left + width * scale, bottom + height * scale, bottom, near, far)
  camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert()
  return true
}
