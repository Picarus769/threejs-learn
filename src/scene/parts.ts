// 常用建模函数。p 是相对于父节点的位置，长度单位米。网格负责外形，材质负责表面反射。
import * as T from 'three'
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js'
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js'
import type { Vec } from '../../shared/arm'

export const paint = (color: number, metalness = 0.32, roughness = 0.37) =>
  new T.MeshStandardMaterial({ color, metalness, roughness })
export const orange = paint(0xff7510, 0.28, 0.275),
  amber = paint(0xdf4d06),
  ink = paint(0x232831, 0.38),
  rubber = paint(0x12161c, 0.05, 0.51)
export const iron = paint(0x465061, 0.68, 0.32),
  steel = paint(0xabb6c5, 0.79, 0.29),
  alu = paint(0xdbe1e8, 0.57, 0.34),
  white = paint(0xf7fafb, 0.12)
export const blue = paint(0x1958db, 0.26, 0.28),
  navy = paint(0x133679),
  yellow = paint(0xffbb1c)
export const light = new T.MeshBasicMaterial({ color: 0x48ffb6 })
export const pi = Math.PI
// 泛型 P 保留传入对象的具体类型。例如传入 Mesh，返回值仍可以访问 geometry。
export function add<P extends T.Object3D>(parent: T.Object3D, obj: P, p: Vec): P {
  obj.position.set(...p)
  parent.add(obj)
  return obj
}
export const group = (parent: T.Object3D, p: Vec = [0, 0, 0]) => add(parent, new T.Group(), p)
export function mesh(parent: T.Object3D, m: T.Material, geo: T.BufferGeometry, p: Vec) {
  const o = add(parent, new T.Mesh(geo, m), p)
  o.castShadow = o.receiveShadow = true
  return o
}
// 没有圆角时直接使用基础盒子。圆角需要更多三角形，主要用在外壳和可见边缘。
export function box(parent: T.Object3D, m: T.Material, p: Vec, s: Vec, r = 0) {
  return mesh(parent, m, r ? new RoundedBoxGeometry(...s, r > 0.025 ? 3 : 1, r) : new T.BoxGeometry(...s), p)
}
// Three.js 圆柱默认沿 Y 轴。想让轴承朝 X 或 Z，就把整个网格旋转四分之一圈。
export function cyl(
  parent: T.Object3D,
  m: T.Material,
  p: Vec,
  r: number,
  h: number,
  axis = 'y',
  n = 40,
  top = r,
) {
  const o = mesh(parent, m, new T.CylinderGeometry(top, r, h, n), p)
  if (axis === 'x') o.rotation.z = -pi / 2
  if (axis === 'z') o.rotation.x = pi / 2
  return o
}
// 车削圆角件。截面两边的小倒角产生连续高光。
export function drum(
  parent: T.Object3D,
  m: T.Material,
  p: Vec,
  r: number,
  h: number,
  axis = 'y',
  b = 0.01,
  top = r,
) {
  const d = Math.min(b, h * 0.4, r * 0.3)
  const a = h * 0.5
  // 截面数组的两个分量分别是离轴半径和轴向高度。边缘多加几个点可近似圆角。
  const curve = [
    [0, -a],
    [r - d, -a],
    [r - 0.28 * d, -a + 0.28 * d],
    [r, -a + d],
    [top, a - d],
    [top - 0.28 * d, a - 0.28 * d],
    [top - d, a],
    [0, a],
  ]
  const g = new T.LatheGeometry(
    curve.map(([x, y]) => new T.Vector2(x, y)),
    56,
  )
  const o = mesh(parent, m, g, p)
  if (axis === 'x') o.rotation.z = -pi / 2
  if (axis === 'z') o.rotation.x = pi / 2
  return o
}
export function bolts(
  parent: T.Object3D,
  p: Vec,
  r: number,
  n: number,
  axis = 'z',
  size = 0.009,
  mat: T.Material = steel,
) {
  for (let i = 0; i < n; i++) {
    // 一圈 2π 平均分成 n 份。角度额外偏移半格，让螺栓避开正中线。
    const u = r * Math.sin(((i + 0.5) * pi * 2) / n),
      v = r * Math.cos(((i + 0.5) * pi * 2) / n)
    const [x, y, z] = p
    const pos: Vec = axis === 'z' ? [x + u, y + v, z] : axis === 'y' ? [x + u, y, z + v] : [x, y + u, z + v]
    cyl(parent, mat, pos, size, size * 0.68, axis, 8)
    cyl(parent, rubber, pos, size * 0.52, size * 0.72, axis, 6)
  }
}
// 用控制点确定曲线，再用 TubeGeometry 沿曲线扫出有厚度的管道。
export function hose(parent: T.Object3D, m: T.Material, pts: Vec[], r: number) {
  const curve = new T.CatmullRomCurve3(pts.map((p) => new T.Vector3(...p)))
  return mesh(parent, m, new T.TubeGeometry(curve, 36, r, 10, false), [0, 0, 0])
}
// 在内存中的 Canvas 画文字，再作为纹理贴到平面。这样铭牌会跟着模型旋转和缩放。
export function label(
  parent: T.Object3D,
  p: Vec,
  w: number,
  h: number,
  txt: string,
  color = '#fefefe',
  back = '',
  font = 'bold',
  size = 0.8,
) {
  const c = document.createElement('canvas')
  c.width = 512
  c.height = Math.round((512 * h) / w)
  const ctx = c.getContext('2d')!
  if (back) {
    ctx.fillStyle = back
    ctx.fillRect(0, 0, c.width, c.height)
  }
  ctx.fillStyle = color
  ctx.font = font + ' ' + c.height * size + 'px Arial'
  ctx.textBaseline = 'middle'
  ctx.textAlign = 'center'
  ctx.fillText(txt, 256, c.height * 0.555, 500)
  const map = new T.CanvasTexture(c)
  map.colorSpace = T.SRGBColorSpace
  map.anisotropy = 8
  const mat = new T.MeshBasicMaterial({
    map,
    transparent: true,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -1,
  })
  return add(parent, new T.Mesh(new T.PlaneGeometry(w, h), mat), p)
}
// 按刚性节点与材质合批。子 Group 保留独立关节变换。
// 只合并同一刚性节点下材质相同的网格。跨关节合并会让两个关节无法独立运动。
export function batch(root: T.Group) {
  const map = new Map<T.Material, T.BufferGeometry[]>()
  for (const o of [...root.children]) {
    if (o instanceof T.Group) batch(o)
    if (!(o instanceof T.Mesh) || o.material.transparent || o.material.map) continue
    o.updateMatrix()
    // 合并前统一为非索引几何体，并把网格自己的局部变换写进顶点，保留原来的装配位置。
    const g = o.geometry.index ? o.geometry.toNonIndexed() : o.geometry
    g.applyMatrix4(o.matrix)
    if (!map.has(o.material)) map.set(o.material, [])
    map.get(o.material)!.push(g)
    root.remove(o)
    o.geometry.dispose()
  }
  for (const [mat, geos] of map) {
    const merged = mergeGeometries(geos)
    if (merged) mesh(root, mat, merged, [0, 0, 0])
    geos.forEach((g) => g.dispose())
  }
}
