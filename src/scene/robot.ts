// 装配顺序从底板到夹指。每个关节都是一个独立 Group，子节点位置相对于父节点。
// 先找 makeRobot 中的父子关系，再看末尾 update 如何给这些节点赋角度。
import * as T from 'three'
import { ARM, RAD, type Angles, type Vec } from '../../shared/arm'
import {
  group,
  box,
  cyl,
  drum,
  bolts,
  hose,
  label,
  batch,
  paint,
  orange,
  amber,
  ink,
  iron,
  alu,
  rubber,
  steel,
  yellow,
  light,
  pi,
  mesh,
} from './parts'

// 轴承用多个同心圆盘叠成。side 的正负决定盖板在轴的哪一侧，尺寸按半径成比例缩放。
function bearing(g: T.Group, x: number, r: number, z: number, side: number, cap = false) {
  const at = (d: number): Vec => [x, 0, z + side * d * r]
  drum(g, amber, at(0), r, 0.12 * r, 'z')
  drum(g, rubber, at(0.078), 0.94 * r, 0.091 * r, 'z')
  drum(g, iron, at(0.132), 0.889 * r, 0.055 * r, 'z')
  drum(g, ink, at(0.21), 0.854 * r, 0.16 * r, 'z')
  drum(g, steel, at(0.303), 0.645 * r, 0.038 * r, 'z')
  drum(g, cap ? orange : ink, at(0.345), 0.606 * r, 0.083 * r, 'z')
  drum(g, cap ? orange : rubber, at(0.39), r * 0.46, 0.03 * r, 'z')
  bolts(g, at(0.29), 0.75 * r, 10, 'z', r * 0.049)
  if (!cap) {
    drum(g, iron, at(0.416), r * 0.295, 0.04 * r, 'z')
    drum(g, ink, at(0.449), r * 0.238, 0.04 * r, 'z')
    bolts(g, at(0.47), r * 0.155, 4, 'z', r * 0.03)
  }
}
// 压铸件沿 X 延伸，两端圆心与关节同心。
function casting(
  g: T.Group,
  m: T.Material,
  len: number,
  r0: number,
  r1: number,
  z: number,
  depth: number,
  bevel: number,
) {
  // 先在二维平面拼出两端带圆弧的轮廓，再沿厚度方向挤出。倒角让边缘能接住灯光。
  const shape = new T.Shape()
  shape.absarc(0, 0, r0, pi / 2, pi * 1.5, false)
  shape.lineTo(len, -r1)
  shape.absarc(len, 0, r1, pi * 1.5, pi * 2.5, false)
  shape.closePath()
  mesh(
    g,
    m,
    new T.ExtrudeGeometry(shape, {
      depth: depth - bevel * 2,
      bevelEnabled: true,
      bevelThickness: bevel,
      bevelSize: bevel,
      bevelSegments: 4,
      curveSegments: 24,
    }),
    [0, 0, z - depth / 2 + bevel],
  )
}

// 固定底座属于世界坐标，不能跟着 J1 旋转。正负号组合用一份代码生成四角的紧固件。
function plinth(base: T.Group) {
  box(base, rubber, [0, 0.017, 0], [0.81, 0.034, 0.78], 0.016)
  box(base, iron, [0, 0.055, 0], [0.8, 0.065, 0.77], 0.019)
  box(base, steel, [0, 0.091, 0], [0.775, 0.011, 0.745], 0.005)
  box(base, ink, [0, 0.11, 0], [0.67, 0.04, 0.67], 0.018)
  for (const sign of [-1, 1])
    for (const other of [-1, 1]) {
      const x = 0.339 * sign,
        z = 0.32 * other
      cyl(base, ink, [x, 0.1, z], 0.033, 0.011)
      cyl(base, alu, [x, 0.113, z], 0.022, 0.02, 'y', 6)
      cyl(base, rubber, [x, 0.124, z], 0.012, 0.003, 'y', 6)
      cyl(base, steel, [x * 0.83, 0.13, z * 0.86], 0.021, 0.016, 'y', 6)
    }
  drum(base, rubber, [0, 0.15, 0], 0.316, 0.056)
  bolts(base, [0, 0.179, 0], 0.287, 16, 'y', 0.014)
  drum(base, ink, [0, 0.224, 0], 0.263, 0.14, 'y', 0.016, 0.237)
  for (let i = 0; i < 18; i++) {
    const a = (i * pi) / 9
    box(
      base,
      ink,
      [0.249 * Math.sin(a), 0.212, 0.249 * Math.cos(a)],
      [0.026, 0.088, 0.048],
      0.005,
    ).rotation.y = a
  }
  drum(base, steel, [0, 0.285, 0], 0.241, 0.022)
  drum(base, rubber, [0, 0.305, 0], 0.231, 0.024)
  box(base, ink, [-0.052, 0.208, 0.26], [0.214, 0.1, 0.075], 0.01)
  label(base, [-0.052, 0.212, 0.299], 0.17, 0.046, 'AR6   /   01', '#151a21', '#f1f1ed')
  for (const x of [-0.18, -0.24]) {
    cyl(base, iron, [x, 0.174, 0.259], 0.031, 0.09, 'z', 8)
    cyl(base, rubber, [x, 0.174, 0.319], 0.023, 0.055, 'z')
    hose(
      base,
      rubber,
      [
        [x, 0.174, 0.34],
        [x, 0.15, 0.39],
        [x - 0.05, 0.04, 0.46],
        [x - 0.36, 0.017, 0.46],
        [x - 0.48, 0.017, 0.15],
        [x - 0.48, 0.017, -0.4],
        [x - 0.41, 0.017, -0.63],
        [0.34, 0.017, -0.76],
        [1.3, 0.017, -0.67],
      ],
      0.013,
    )
  }
}

export function makeRobot(parent: T.Scene) {
  const base = group(parent)
  plinth(base)
  // J1 的局部原点在底座轴线上。转动它时整条连杆链一起转，底板保持不动。
  const hub = group(base)
  drum(hub, orange, [0, 0.357, 0], 0.245, 0.09, 'y', 0.013, 0.245)
  drum(hub, amber, [0, 0.324, 0], 0.241, 0.01)
  box(hub, orange, [0.008, 0.438, -0.043], [0.443, 0.21, 0.304], 0.063)
  box(hub, orange, [0.115, 0.49, -0.105], [0.338, 0.232, 0.201], 0.056)
  drum(hub, orange, [0.115, 0.57, -0.118], 0.176, 0.229, 'z', 0.026)
  bearing(group(hub, [0, 0.57, 0]), 0.115, 0.16, -0.232, -1, true)
  // 前后两侧的伺服电机和检修盖
  box(hub, ink, [-0.17, 0.46, -0.028], [0.18, 0.2, 0.285], 0.036)
  box(hub, iron, [-0.203, 0.467, 0.111], [0.093, 0.128, 0.021], 0.009)
  for (let i = 0; i < 5; i++) box(hub, rubber, [-0.203, 0.433 + i * 0.015, 0.124], [0.065, 0.007, 0.004])
  box(hub, light, [-0.204, 0.514, 0.124], [0.048, 0.009, 0.004])
  // J2 的原点放在肩轴。连杆沿局部 X 方向延伸，旋转时就会绕肩轴摆动。
  const upper = group(hub, [ARM.offset, ARM.shoulder, 0])
  casting(upper, orange, ARM.upper, 0.158, 0.109, 0.092, 0.213, 0.028)
  drum(upper, orange, [0, 0, 0.104], 0.196, 0.253, 'z', 0.022)
  bearing(upper, 0, 0.173, 0.229, 1)
  drum(upper, orange, [ARM.upper, 0, 0.086], 0.159, 0.238, 'z', 0.021)
  bearing(upper, ARM.upper, 0.139, 0.206, 1, true)
  box(upper, orange, [0.43, 0, 0.018], [0.55, 0.209, 0.121], 0.038)
  for (const sign of [-1, 1]) {
    const rib = box(upper, orange, [0.443, 0.111 * sign, 0.181], [0.527, 0.025, 0.048], 0.012)
    rib.rotation.z = -sign * 0.05
  }
  label(upper, [0.43, 0.004, 0.2], 0.342, 0.108, 'AXIS', '#202329', '', 'italic 900', 0.99).rotation.z = pi
  label(upper, [0.22, 0, 0.2], 0.071, 0.061, '⚠', '#15191d', '#ffcb14').rotation.z = -pi / 2
  for (const x of [0.24, 0.616])
    for (const y of [-0.083, 0.083]) cyl(upper, amber, [x, y, 0.201], 0.008, 0.007, 'z', 6)
  // J3 放在大臂末端。这里仅写局部长度，因为父节点已经负责肩轴的高度、偏移与旋转。
  const fore = group(upper, [ARM.upper, 0, 0])
  drum(fore, iron, [0, 0, -0.047], 0.134, 0.035, 'z')
  drum(fore, orange, [0, 0, -0.148], 0.16, 0.188, 'z', 0.023)
  bearing(fore, 0, 0.135, -0.244, -1)
  box(fore, orange, [0.072, 0, -0.099], [0.525, 0.276, 0.27], 0.055)
  box(fore, orange, [0.202, 0, -0.005], [0.385, 0.256, 0.256], 0.053)
  box(fore, amber, [-0.183, 0, -0.098], [0.025, 0.234, 0.23], 0.012)
  box(fore, ink, [-0.248, 0, -0.1], [0.125, 0.231, 0.23], 0.034)
  for (let i = 0; i < 6; i++) box(fore, rubber, [-0.289 + i * 0.011, 0, 0.016], [0.005, 0.142, 0.008])
  box(fore, ink, [0.264, 0.106, 0], [0.188, 0.083, 0.2], 0.021)
  box(fore, orange, [0.26, 0.155, 0], [0.18, 0.032, 0.193], 0.01)
  label(fore, [0.289, 0, 0.124], 0.12, 0.047, 'AR-6', '#1b1918')
  drum(fore, amber, [0.372, 0, 0], 0.133, 0.048, 'x')
  drum(fore, ink, [0.423, 0, 0], 0.134, 0.076, 'x', 0.012, 0.116)
  bolts(fore, [0.392, 0, 0], 0.12, 12, 'x')
  drum(fore, steel, [0.464, 0, 0], 0.115, 0.02, 'x')
  // J4 绕小臂纵轴滚转。腕部是它的后代，滚转会改变下一关节的俯仰平面。
  const roll = group(fore)
  drum(roll, orange, [0.622, 0, 0], 0.116, 0.294, 'x', 0.014, 0.083)
  drum(roll, ink, [0.775, 0, 0], 0.084, 0.026, 'x')
  drum(roll, steel, [0.797, 0, 0], 0.084, 0.018, 'x')
  drum(roll, orange, [0.862, 0, 0], 0.089, 0.11, 'x')
  box(roll, orange, [0.947, 0, -0.055], [0.202, 0.164, 0.109], 0.03)
  drum(roll, orange, [ARM.fore, 0, -0.056], 0.104, 0.121, 'z', 0.014)
  bearing(roll, ARM.fore, 0.093, -0.114, -1)
  // J5 位于小臂末端。注意这里沿父节点的局部 X 平移，不能直接把距离加到世界 X 上。
  const wrist = group(roll, [ARM.fore, 0, 0])
  drum(wrist, orange, [0, 0, 0.052], 0.103, 0.111, 'z', 0.012)
  bearing(wrist, 0, 0.087, 0.107, 1)
  box(wrist, orange, [0.069, 0, 0.018], [0.151, 0.16, 0.15], 0.027)
  drum(wrist, ink, [0.141, 0, 0], 0.091, 0.04, 'x')
  const tool = group(wrist)
  drum(tool, steel, [0.173, 0, 0], 0.078, 0.031, 'x')
  drum(tool, rubber, [0.199, 0, 0], 0.086, 0.028, 'x')
  bolts(tool, [0.213, 0, 0], 0.072, 10, 'x', 0.006)
  box(tool, iron, [0.246, 0, 0], [0.068, 0.145, 0.238], 0.012)
  box(tool, ink, [0.289, 0, 0], [0.028, 0.115, 0.317], 0.005)
  box(tool, steel, [0.309, 0, 0], [0.015, 0.096, 0.31], 0.004)
  for (const sign of [-1, 1]) {
    box(tool, ink, [0.243, 0.074 * sign, 0], [0.049, 0.012, 0.106], 0.004)
    box(tool, yellow, [0.242, 0.081 * sign, 0], [0.023, 0.004, 0.055])
    hose(
      tool,
      sign > 0 ? ink : iron,
      [
        [0.14, sign * 0.06, 0],
        [0.144, sign * 0.103, 0.016],
        [0.21, sign * 0.116, 0.056],
        [0.251, sign * 0.078, 0.077],
      ],
      0.006,
    )
  }
  // 用 -1 和 1 镜像构造两根手指。更新时让它们沿相反方向移动，夹持中心就能保持不变。
  const fingers = [-1, 1].map((sign) => {
    const finger = group(tool)
    box(finger, ink, [0.332, 0, 0], [0.034, 0.105, 0.062], 0.006)
    box(finger, steel, [0.394, 0, sign * 0.012], [0.126, 0.078, 0.032], 0.006)
    box(finger, rubber, [0.425, 0, -sign * 0.008], [0.063, 0.076, 0.014], 0.003)
    for (const x of [0.36, 0.38]) cyl(finger, ink, [x, 0, sign * 0.028], 0.006, 0.005, 'z', 6)
    return finger
  })
  // 工具中心是空节点，肉眼看不到几何体，却能通过 getWorldPosition 读出最终夹持位置。
  const tcp = group(tool, [ARM.tool, 0, 0])
  base.name = 'AXIS_AR6'
  hub.name = 'J1_Base'
  upper.name = 'J2_Shoulder'
  fore.name = 'J3_Elbow'
  roll.name = 'J4_Roll'
  wrist.name = 'J5_Wrist'
  tool.name = 'J6_Tool'
  fingers.forEach((o, i) => (o.name = 'Gripper_' + (i + 1)))
  tcp.name = 'TCP'
  // 软管的一端在机身，一端在腕部。位于小臂局部空间的管段随小臂刚性旋转。
  for (const sign of [-1, 1]) {
    hose(
      fore,
      rubber,
      [
        [-0.224, 0.091, -0.13 + sign * 0.031],
        [-0.24, 0.224, -0.13 + sign * 0.031],
        [-0.056, 0.281, -0.066 + sign * 0.03],
        [0.234, 0.232, sign * 0.032],
        [0.51, 0.151, sign * 0.032],
        [0.7, 0.107, sign * 0.032],
        [0.855, 0.095, sign * 0.032],
      ],
      sign === 1 ? 0.022 : 0.014,
    )
    cyl(fore, iron, [0.85, 0.105, sign * 0.032], 0.026, 0.053, 'x', 8)
  }
  for (const x of [0.256, 0.561]) box(fore, ink, [x, x > 0.4 ? 0.137 : 0.209, 0], [0.04, 0.066, 0.129], 0.012)
  batch(base)
  // 软管控制点随关节移动。只改 position/normal 属性，避免每帧分配 GPU 对象。
  const tubes = [0, 1].map((i) => {
    const curve = new T.CatmullRomCurve3(Array.from({ length: 7 }, () => new T.Vector3()))
    const geo = new T.TubeGeometry(curve, 40, i ? 0.014 : 0.024, 10, false)
    const tube = mesh(hub, i ? paint(0x373f4b) : rubber, geo, [0, 0, 0])
    tube.frustumCulled = false
    return (a: number, b: number) => {
      // 把随肩轴运动的控制点变换到转台坐标。二维旋转公式中 cos 保留同向分量，sin 负责交叉分量。
      const point = (x: number, y: number, z: number) =>
        new T.Vector3(
          ARM.offset + Math.cos(a) * x - Math.sin(a) * y,
          ARM.shoulder + Math.sin(a) * x + Math.cos(a) * y,
          z,
        )
      // 靠近肘部的控制点还要先经历小臂旋转，再交给 point 处理大臂旋转。
      const last = (x: number, y: number, z: number) =>
        point(ARM.upper + x * Math.cos(b) - y * Math.sin(b), x * Math.sin(b) + y * Math.cos(b), z)
      const z = -0.15 + i * 0.062
      curve.points = [
        new T.Vector3(-0.205, 0.51, z),
        new T.Vector3(-0.283, 0.728, z),
        point(0.37, 0.34, z),
        point(0.735, 0.374, z),
        last(-0.37, 0.059, z),
        last(-0.351, 0.032, z),
        last(-0.28, 0.026, z),
      ]
      curve.updateArcLengths()
      const { normals, binormals } = curve.computeFrenetFrames(40, false)
      // 直接修改已有顶点缓冲。position 决定形状，normal 决定光照，二者需要同时更新。
      const positions = geo.attributes.position,
        ns = geo.attributes.normal
      for (let j = 0; j <= 40; j++) {
        // 沿管线长度采样一个截面中心。每个截面有 10 段，首尾位置重合，所以需要 11 个顶点。
        const p = curve.getPointAt(j / 40)
        for (let k = 0; k <= 10; k++) {
          const t = (k * pi) / 5,
            idx = j * 11 + k
          // 沿截面的两条正交方向用正余弦组合出圆周方向。乘半径再加中心点就得到管壁顶点。
          const n = normals[j].clone().multiplyScalar(-Math.cos(t)).addScaledVector(binormals[j], Math.sin(t))
          ns.setXYZ(idx, n.x, n.y, n.z)
          const v = n.multiplyScalar(i ? 0.014 : 0.024).add(p)
          positions.setXYZ(idx, v.x, v.y, v.z)
        }
      }
      positions.needsUpdate = ns.needsUpdate = true
    }
  })
  let prev = ''
  // 协议传度，Three.js 用弧度。旋转以绝对值赋给节点，重复渲染相同的帧不会累积误差。
  function update(q: Angles, grip: number) {
    const [yaw, lift, bend, j4, j5, j6] = q.map((n) => n * RAD)
    hub.rotation.y = -yaw
    // 模型沿 +X 建造，业务角 J2 为零时要求竖直朝上，因此先旋转 90° 再减去俯仰角。
    upper.rotation.z = pi / 2 - lift
    fore.rotation.z = -bend
    roll.rotation.x = j4
    wrist.rotation.z = -j5
    tool.rotation.x = j6
    fingers.forEach((o, i) => (o.position.z = (i ? 1 : -1) * (0.19 - 0.054 * grip)))
    // 软管建在转台里，J1 回转由父节点自动处理。只有肩肘相对角度改变时才需要重算这段软管。
    const key = lift + ',' + bend
    if (key !== prev) {
      tubes.forEach((fn) => fn(upper.rotation.z, fore.rotation.z))
      prev = key
    }
  }
  return { update, tcp, base }
}
