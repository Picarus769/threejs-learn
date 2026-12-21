// 运动学纯函数。先看 PICK 和 slots，再从 plan 追到 inverse，最后用 forward 验算。
// 关节数组按 J1～J6 排列。这里不依赖 DOM，在 Node 测试中也能直接调用。
// 长度用米，关节角用度。世界坐标 Y 向上，机器人底座中心为原点。
export type Vec = [number, number, number]
export type Angles = [number, number, number, number, number, number]
export const RAD = Math.PI / 180
// offset 是肩轴的水平偏移，shoulder 是离地高度。upper、fore、tool 分别表示两段臂长与工具长度。
export const ARM = { offset: 0.115, shoulder: 0.57, upper: 0.85, fore: 1.02, tool: 0.42 }
export const joints = ['底座回转', '大臂俯仰', '小臂俯仰', '腕部旋转', '腕部俯仰', '末端旋转']
// 每一行是对应关节允许的最小角和最大角。数组下标 0 对应面板上的 J1。
export const limits = [
  [-170, 170],
  [-75, 100],
  [0, 152],
  [-180, 180],
  [-115, 125],
  [-270, 270],
]
export const clamp = (x: number, a = 0, b = 1) => Math.max(a, Math.min(b, x))
// 线性插值。t 为 0 取起点，为 1 取终点，为 0.5 取中点。调用者负责控制 t 的范围。
export const mix = (a: number, b: number, t: number) => a + (b - a) * t
// 三次曲线的导数是 6t(1−t)，所以起点与终点的速度都为零，可以减轻动作段交接时的突变。
export const smooth = (t: number) => t * t * (3 - 2 * t)
export const blend = (a: Angles, b: Angles, t: number) => a.map((x, i) => mix(x, b[i], t)) as Angles
export const distance = (a: Vec, b: Vec) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2])
export const withinLimits = (q: Angles) =>
  q.every((n, i) => Number.isFinite(n) && n >= limits[i][0] && n <= limits[i][1])

// 固定竖直夹持姿态，选肘上解。无法到达时拒绝，避免把错误目标投影到边界。
export function inverse([x, y, z]: Vec): Angles | null {
  const { offset, shoulder, upper: a, fore: b, tool } = ARM
  // 从上往下看，X 和 Z 决定底座朝向。atan2 能区分四个象限，也能处理 x 为零的情况。
  const yaw = Math.atan2(z, x)
  // 将三维问题化成肩轴所在平面里的两连杆问题。水平距离要扣掉肩轴偏移。
  const r = Math.hypot(x, z) - offset
  // 夹爪朝下，腕心就在 TCP 上方一个工具长度。减去肩高后得到相对肩轴的高度。
  const h = y + tool - shoulder
  // 余弦定理反求肘角的余弦。若绝对值大于 1，两根连杆无法拼出目标三角形。
  const c = (r * r + h * h - a * a - b * b) / (2 * a * b)
  if (r < 0 || Math.abs(c) > 1) return null
  const elbow = Math.acos(c)
  // 从竖直方向计算肩到腕的连线角，再减去大臂与这条连线的夹角，所以第一个 atan2 的参数是 r、h。
  const lift = Math.atan2(r, h) - Math.atan2(b * Math.sin(elbow), a + b * c)
  // J4 固定为零，J2 + J3 + J5 = 180° 使工具朝下。J6 抵消底座回转，让工件保持世界朝向。
  const q: Angles = [yaw / RAD, lift / RAD, elbow / RAD, 0, 180 - (lift + elbow) / RAD, -yaw / RAD]
  return withinLimits(q) ? q : null
}

// 局部坐标变换，从腕部向底座累积。与 Three.js 的层级变换分开实现，便于交叉验证。
export function skeleton(q: Angles): { elbow: Vec; wrist: Vec; tcp: Vec } {
  const [yaw, lift, bend, roll, pitch] = q.map((n) => n * RAD)
  const { offset, shoulder, upper, fore, tool } = ARM
  // 业务肩角从竖直起算，三角函数投影从水平起算。换好基准再叠加肘部弯曲。
  const a = Math.PI / 2 - lift
  const b = a - bend
  // 先从肩轴走到肘轴，再由肘轴走到腕心。长度乘 cos 得水平投影，乘 sin 得竖直投影。
  const ex = offset + upper * Math.cos(a),
    ey = shoulder + upper * Math.sin(a)
  const wx = ex + fore * Math.cos(b),
    wy = ey + fore * Math.sin(b)
  // 把连杆平面中的位置绕底座旋回世界坐标。Y 是竖直轴，因此回转不改变 y。
  const point = (x: number, y: number, z = 0): Vec => [
    x * Math.cos(yaw) - z * Math.sin(yaw),
    y,
    x * Math.sin(yaw) + z * Math.cos(yaw),
  ]
  // 工具先经历 J5 俯仰，再经历 J4 滚转。J6 只改变工具绕自身轴的方向，轴线上的 TCP 位置不变。
  const tx = tool * Math.cos(pitch),
    ty = -tool * Math.sin(pitch)
  return {
    elbow: point(ex, ey),
    wrist: point(wx, wy),
    tcp: point(
      wx + tx * Math.cos(b) - ty * Math.cos(roll) * Math.sin(b),
      wy + tx * Math.sin(b) + ty * Math.cos(roll) * Math.cos(b),
      ty * Math.sin(roll),
    ),
  }
}
export const forward = (q: Angles) => skeleton(q).tcp
export const PICK: Vec = [1.18, 0.545, -0.52]
export const slots: Vec[] = [
  [0.42, 0.485, 0.89],
  [0.85, 0.485, 0.89],
  [0.42, 0.485, 1.23],
  [0.85, 0.485, 1.23],
]
export const HOME: Angles = inverse([1.03, 1.05, 0.18])!
// 手动点动用肘、腕、工具中心三个点近似检查工装范围。完整连杆的体积没有参与检测。
export function validPose(q: Angles) {
  if (!withinLimits(q)) return false
  const { elbow, wrist, tcp } = skeleton(q)
  for (const [x, y, z] of [elbow, wrist, tcp]) {
    if (y < 0.14 || (y < 0.83 && Math.hypot(x, z) < 0.35)) return false
    if (x > 0.83 && x < 3 && Math.abs(z + 0.52) < 0.49 && y < 0.71) return false
    if (x > -0.12 && x < 1.37 && z > 0.47 && z < 1.63 && y < 0.64) return false
  }
  return true
}

// 每项由工序名称和标称秒数组成。下标也被工件显示逻辑使用，调整顺序时需要同步核对 cell.ts。
export const phases = [
  ['下降取料', 1.25],
  ['夹紧工件', 0.52],
  ['提升工件', 1.18],
  ['移向托盘', 2.32],
  ['下降放料', 1.22],
  ['松开夹爪', 0.52],
  ['抬升回撤', 1.12],
  ['返回取料', 2.17],
] as const
export const cycleSeconds = phases.reduce((s, p) => s + p[1], 0)

// 空中段用柱坐标插值，避免直线穿过基座。两端速度为 0。
export function transit(slot: number, t: number): Vec {
  const [x, , z] = slots[slot]
  // 把水平位置拆成方向和半径。中段 sin(πt) 最大，机械臂会略微收回，同时把工件抬高。
  const angle = mix(Math.atan2(PICK[2], PICK[0]), Math.atan2(z, x), t)
  const r = mix(Math.hypot(PICK[0], PICK[2]), Math.hypot(x, z), t) - 0.14 * Math.sin(Math.PI * t)
  return [r * Math.cos(angle), 0.92 + 0.18 * Math.sin(Math.PI * t), r * Math.sin(angle)]
}
// 纯函数让相同槽位、工序和进度总是得到相同姿态，切回自动时可据此重建挂起的动作。
export function plan(slot: number, phase: number, fraction: number) {
  const t = smooth(clamp(fraction))
  // 复制坐标再修改高度，否则下一次调用可能读到被上一次运动改写的取放点。
  const pos: Vec = [...(phase <= 2 ? PICK : slots[slot])]
  if (phase === 0 || phase === 4) pos[1] = mix(0.92, pos[1], t)
  if (phase === 2 || phase === 6) pos[1] = mix(pos[1], 0.92, t)
  const tcp = phase === 3 ? transit(slot, t) : phase === 7 ? transit(slot, 1 - t) : pos
  // 用工序编号查表。夹紧时从 0 变到 1，松开时用 1−t 反向变化。
  const grip = [0, t, 1, 1, 1, 1 - t, 0, 0][phase]
  return { q: inverse(tcp)!, grip }
}
