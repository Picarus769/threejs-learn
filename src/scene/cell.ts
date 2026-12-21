// 工站负责输送线、托盘、工件与路径。静态物体在初始化时生成，update 依据服务器帧切换工件位置。
import * as T from 'three'
import { PICK, slots, smooth, transit, type Vec } from '../../shared/arm'
import type { Frame } from '../../shared/protocol'
import {
  group,
  box,
  cyl,
  drum,
  paint,
  label,
  batch,
  ink,
  rubber,
  steel,
  iron,
  alu,
  blue,
  navy,
  yellow,
  white,
  pi,
} from './parts'

// 用离屏画布绘制可重复的网格纹理。让贴图平铺，比为每条地面细线创建独立网格更简单。
function floor(scene: T.Scene) {
  const c = document.createElement('canvas')
  c.width = c.height = 1024
  const ctx = c.getContext('2d')!
  ctx.fillStyle = '#e1e6ec'
  ctx.fillRect(0, 0, 1024, 1024)
  ctx.strokeStyle = '#bbc5d1'
  ctx.lineWidth = 2
  for (let i = 0; i <= 1024; i += 128) {
    ctx.beginPath()
    ctx.moveTo(0, i)
    ctx.lineTo(1024, i)
    ctx.moveTo(i, 0)
    ctx.lineTo(i, 1024)
    ctx.stroke()
  }
  for (let i = 0; i < 1024; i += 256)
    for (let j = 0; j < 1024; j += 256) {
      ctx.fillStyle = '#919faf'
      ctx.fillRect(i - 9, j - 1.5, 18, 3)
      ctx.fillRect(i - 1.5, j - 9, 3, 18)
    }
  const map = new T.CanvasTexture(c)
  map.wrapS = map.wrapT = T.RepeatWrapping
  map.repeat.set(32, 32)
  map.anisotropy = 8
  map.colorSpace = T.SRGBColorSpace
  const ground = new T.Mesh(
    new T.PlaneGeometry(64, 64),
    new T.MeshStandardMaterial({ map, roughness: 0.85, metalness: 0 }),
  )
  ground.rotation.x = -pi / 2
  ground.receiveShadow = true
  scene.add(ground)
  // 预画一张中心深、边缘透明的贴片，模拟设备接触地面时的局部暗部。
  const shadow = document.createElement('canvas')
  shadow.width = shadow.height = 256
  const sc = shadow.getContext('2d')!
  const gradient = sc.createRadialGradient(128, 128, 0, 128, 128, 128)
  for (const [x, a] of [
    [0, 0.96],
    [0.45, 0.56],
    [0.72, 0.17],
    [1, 0],
  ])
    gradient.addColorStop(x, 'rgba(23,31,46,' + a + ')')
  sc.fillStyle = gradient
  sc.fillRect(0, 0, 256, 256)
  const shadowMap = new T.CanvasTexture(shadow)
  function contact(x: number, z: number, w: number, h: number, opacity: number, y = 0.002) {
    const pad = new T.Mesh(
      new T.PlaneGeometry(w, h),
      new T.MeshBasicMaterial({ map: shadowMap, transparent: true, opacity, depthWrite: false }),
    )
    pad.rotation.x = -pi / 2
    pad.position.set(x, y, z)
    scene.add(pad)
    return pad
  }
  contact(0, 0, 1.94, 1.81, 0.39)
  contact(0, 0, 1.25, 1.21, 0.76)
  contact(1.78, -0.52, 3.5, 1.45, 0.43)
  contact(0.635, 1.06, 1.93, 1.59, 0.48)
  contact(0.635, 1.06, 1.49, 1.16, 0.47)
  const markings = group(scene)
  const lines = paint(0xf6ac27, 0.1, 0.7)
  for (const z of [-1.04, 1.64]) {
    box(markings, lines, [0.98, 0.002, z], [3.56, 0.003, 0.038])
    for (const x of [-0.8, 2.76])
      box(markings, lines, [x, 0.002, z + (z > 0 ? -0.18 : 0.18)], [0.038, 0.003, 0.398])
  }
  for (const x of [-0.8, 2.76])
    for (let i = 0; i < 8; i++) box(markings, lines, [x, 0.002, -0.57 + i * 0.248], [0.038, 0.003, 0.136])
  batch(markings)
  return { ground, markings, contact }
}

// 输送机沿 X 排列。两条侧梁按 Z 方向对称，滚筒间距由循环索引控制。
function conveyor(g: T.Group) {
  box(g, ink, [1.8, 0.347, -0.52], [1.72, 0.076, 0.625], 0.012)
  for (const sign of [-1, 1]) {
    const z = -0.52 + sign * 0.32
    box(g, iron, [1.8, 0.385, z], [1.76, 0.14, 0.055], 0.012)
    box(g, alu, [1.8, 0.398, z], [1.75, 0.089, 0.06], 0.008)
    for (let j = 0; j < 2; j++) box(g, iron, [1.8, 0.381 + j * 0.034, z], [1.735, 0.009, 0.063])
    for (const x of [1.059, 1.84, 2.53]) {
      const a = z - sign * 0.058
      box(g, alu, [x, 0.19, a], [0.084, 0.321, 0.075], 0.005)
      for (const dx of [-0.019, 0.019]) box(g, iron, [x + dx, 0.19, a], [0.009, 0.32, 0.079])
      box(g, ink, [x, 0.054, a], [0.096, 0.054, 0.094], 0.006)
      cyl(g, rubber, [x, 0.019, a], 0.064, 0.037)
      box(g, iron, [x, 0.336, z], [0.131, 0.121, 0.064], 0.009)
      for (const dx of [-0.042, 0.042]) cyl(g, alu, [x + dx, 0.368, z], 0.011, 0.075, 'z', 6)
      if (sign > 0) box(g, steel, [x, 0.134, -0.52], [0.05, 0.059, 0.49], 0.005)
    }
    for (const x of [0.933, 2.667]) box(g, ink, [x, 0.387, z], [0.032, 0.142, 0.066], 0.009)
  }
  for (let i = 0; i < 21; i++) {
    const x = 0.978 + i * 0.082
    cyl(g, i % 2 === 0 ? steel : alu, [x, 0.432, -0.52], 0.039, 0.575, 'z', 24)
    for (const z of [-0.8, -0.24]) cyl(g, ink, [x, 0.432, z], 0.04, 0.018, 'z', 24)
    cyl(g, iron, [x, 0.425, -0.488], 0.04, 0.009, 'z', 24)
  }
  box(g, ink, [0.96, 0.48, -0.52], [0.038, 0.073, 0.42], 0.007)
  box(g, yellow, [0.96, 0.501, -0.52], [0.041, 0.022, 0.416])
  for (const z of [-0.749, -0.291]) {
    box(g, ink, [1.16, 0.487, z], [0.068, 0.129, 0.047], 0.006)
    box(g, blue, [1.16, 0.537, z], [0.058, 0.067, 0.05], 0.006)
    cyl(g, white, [1.16, 0.546, z], 0.013, 0.058, 'z')
  }
  label(g, [1.47, 0.399, -0.166], 0.325, 0.058, 'INFEED   /   01', '#fff', '#2c3644')
  const status = new T.MeshStandardMaterial({ color: 0x06cc7e, emissive: 0x00cb71, emissiveIntensity: 0.48 })
  const x = 2.465,
    z = -0.82
  box(g, ink, [x, 0.476, z], [0.114, 0.086, 0.101], 0.01)
  cyl(g, iron, [x, 0.649, z], 0.018, 0.258)
  cyl(g, ink, [x, 0.789, z], 0.048, 0.076)
  for (let i = 0; i < 3; i++) {
    cyl(g, [status, paint(0x97581a), paint(0x8d2d2c)][i], [x, 0.856 + i * 0.062, z], 0.044, 0.056)
    cyl(g, ink, [x, 0.886 + i * 0.062, z], 0.046, 0.009)
  }
  drum(g, ink, [x, 1.022, z], 0.047, 0.027)
  return status
}
// 托盘表面的定位区与运动学使用相同的 slots 数据，修改槽位时记得检查底板范围。
function fixture(g: T.Group) {
  const x = 0.635,
    z = 1.06
  for (const sx of [-1, 1])
    for (const sz of [-1, 1]) {
      const a = x + sx * 0.414,
        b = z + sz * 0.324
      cyl(g, ink, [a, 0.025, b], 0.068, 0.05)
      box(g, iron, [a, 0.183, b], [0.082, 0.295, 0.082], 0.005)
      box(g, alu, [a, 0.19, b], [0.056, 0.287, 0.085], 0.003)
      box(g, ink, [a, 0.069, b], [0.094, 0.058, 0.094], 0.008)
      box(g, iron, [x, 0.147, b], [0.827, 0.085, 0.065], 0.004)
      box(g, steel, [a, 0.147, z], [0.055, 0.065, 0.64], 0.003)
    }
  box(g, ink, [x, 0.326, z], [0.985, 0.092, 0.792], 0.024)
  box(g, iron, [x, 0.358, z], [0.996, 0.061, 0.8], 0.013)
  box(g, alu, [x, 0.396, z], [0.973, 0.024, 0.787], 0.009)
  for (const [a, , b] of slots) {
    box(g, ink, [a, 0.409, b], [0.387, 0.007, 0.299], 0.003)
    box(g, iron, [a, 0.412, b], [0.361, 0.005, 0.284])
    for (const dir of [-1, 1]) {
      box(g, steel, [a + dir * 0.176, 0.427, b], [0.018, 0.035, 0.199], 0.004)
      for (const sign of [-1, 1]) {
        cyl(g, steel, [a + dir * 0.119, 0.417, b + 0.138 * sign], 0.012, 0.011)
        cyl(g, rubber, [a + dir * 0.119, 0.423, b + 0.138 * sign], 0.007, 0.002, 'y', 6)
      }
    }
  }
  for (let i = 0; i < 12; i++) {
    const a = x + (i < 6 ? -0.45 : 0.245) + (i % 6) * 0.042
    box(g, yellow, [a, 0.348, z + 0.401], [0.023, 0.046, 0.003]).rotation.z = -0.46
  }
  label(g, [x, 0.35, z + 0.402], 0.285, 0.06, 'PALLET   /   04', '#f7fafc', '#202734')
}

// 先画一个完整模组作为原型。重复实例可以共享几何体和材质，同时保留独立位置。
function modulePart() {
  const g = new T.Group()
  box(g, ink, [0, -0.058, 0], [0.294, 0.026, 0.215], 0.008)
  box(g, navy, [0, -0.019, 0], [0.308, 0.079, 0.233], 0.012)
  box(g, blue, [0, 0.018, 0], [0.316, 0.104, 0.238], 0.014)
  box(g, navy, [0, 0.057, 0], [0.317, 0.006, 0.239], 0.002)
  box(g, blue, [0, 0.066, 0], [0.313, 0.013, 0.234], 0.005)
  box(g, ink, [0, 0.073, 0], [0.23, 0.004, 0.158], 0.002)
  box(g, iron, [0, 0.076, 0], [0.214, 0.004, 0.141], 0.002)
  for (const x of [-0.134, 0.134])
    for (const z of [-0.09, 0.09]) cyl(g, alu, [x, 0.074, z], 0.009, 0.006, 'y', 6)
  for (let i = 0; i < 9; i++) box(g, ink, [-0.083 + i * 0.012, 0.079, 0], [0.006, 0.002, 0.104])
  box(g, white, [0.059, 0.079, 0], [0.071, 0.002, 0.097])
  for (let i = 0; i < 8; i++)
    box(g, ink, [0.058, 0.081, -0.033 + i * 0.007], [0.052, 0.002, i % 2 ? 0.002 : 0.004])
  for (const z of [-0.119, 0.119]) {
    box(g, navy, [0, 0.013, z], [0.135, 0.043, 0.004], 0.002)
    for (const x of [-0.11, 0.11]) box(g, alu, [x, 0.026, z], [0.023, 0.046, 0.006], 0.003)
  }
  batch(g)
  return g
}
// 用与自动运动相同的 transit 函数生成路径。曲线只负责展示，位置控制仍由服务器计算。
function track(scene: T.Scene, slot: number) {
  const points = [PICK, ...Array.from({ length: 61 }, (_, i) => transit(slot, i / 60)), slots[slot]]
  const spline = new T.CatmullRomCurve3(points.map((p) => new T.Vector3(...p)))
  const geo = new T.TubeGeometry(spline, 165, 0.004, 6, false)
  const mat = new T.MeshBasicMaterial({ color: 0x2465fe, transparent: true, opacity: 0.78 })
  const g = group(scene)
  // 缩短索引，留下等长间隔，线宽保持世界单位。
  const index = geo.getIndex()!.array
  geo.setIndex(Array.from(index).filter((_, i) => Math.floor(i / 36) % 5 < 3))
  g.add(new T.Mesh(geo, mat))
  for (const p of [PICK, slots[slot]]) {
    const ring = new T.Mesh(new T.RingGeometry(0.205, 0.211, 64), mat)
    ring.rotation.x = -pi / 2
    ring.position.set(p[0], p[1] + 0.012, p[2])
    g.add(ring)
  }
  return g
}
export function makeCell(scene: T.Scene) {
  const { ground, markings, contact } = floor(scene)
  const statics = group(scene)
  statics.name = 'Infeed_and_pallet'
  const status = conveyor(statics)
  fixture(statics)
  batch(statics)
  const part = modulePart()
  // 前四个索引对应托盘，索引 4 用于当前工件或补位，其余两个表示输送线上的来料。
  const parts = Array.from({ length: 7 }, () => part.clone())
  parts.forEach((p, i) => (p.name = 'Module_' + (i + 1)))
  scene.add(...parts)
  const paths = slots.map((_, i) => track(scene, i))
  const shades = Array.from({ length: 7 }, () => contact(0, 0, 0.56, 0.43, 0.62))
  // 没有坐标就隐藏对应模型和阴影。使用固定对象反复定位，避免每个周期都创建新网格。
  const place = (i: number, p?: Vec) => {
    const part = parts[i],
      pad = shades[i]
    part.visible = !!p
    pad.visible = !!p
    if (!p) return
    part.position.set(...p)
    const y = p[2] < -0.18 ? 0.473 : 0.416
    pad.position.set(p[0], y, p[2])
    pad.visible = p[1] - y < 0.13
  }
  function update(s: Frame, tcp: Vec, showTrack: boolean) {
    const { slot, phase, fraction: t, mode } = s
    status.color.set(s.fault ? 0xff251b : s.running ? 0x00db77 : 0xffbb29)
    status.emissive.copy(status.color)
    paths.forEach((g, i) => (g.visible = showTrack && slot === i && mode === 'auto'))
    const dropped = phase >= 5
    // 工序 2 到 4 对应提升、横移、下降。此时蓝色模组跟随 TCP，进入松开阶段后转交托盘。
    const held = phase >= 2 && phase < 5 && mode === 'auto'
    // feed 从 0 逐渐变为 1，代表后方工件前进一个间距。先等当前工件抬高再开始补料。
    const feed = dropped
      ? 1
      : held
        ? smooth(Math.min(1, phase === 2 ? Math.max(0, t - 0.4) * 0.72 : phase === 3 ? 0.432 + t * 1.25 : 1))
        : 0
    for (let i = 0; i < 4; i++) place(i, i < slot || (slot === i && dropped) ? slots[i] : undefined)
    place(4, held ? tcp : dropped ? undefined : PICK)
    for (let i = 1; i <= 2; i++) place(i + 4, [PICK[0] + 0.56 * (i - feed), PICK[1], PICK[2]])
    if (dropped) place(4, [PICK[0] + 1.12, PICK[1], PICK[2]])
  }
  return { update, ground, markings, statics, parts }
}
