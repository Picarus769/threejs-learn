// 虚拟设备的业务规则。command 处理一次操作，tick 推进一小段时间。
// 例如“启动”只改变运行标志，真正改变关节角的是后续的 tick。
// 这一层不依赖 React、网络或显卡，测试可以直接 new Simulator() 手动推进。
import {
  blend,
  clamp,
  distance,
  forward,
  HOME,
  inverse,
  mix,
  phases,
  plan,
  smooth,
  validPose,
  type Angles,
  type Vec,
} from '../shared/arm'
import { faults, type Cmd, type Frame, type Job, type Level, type Records } from '../shared/protocol'

type Snapshot = { state: Frame; records: Records }
// 一次手动过渡要记住起点和终点。elapsed 是已走时间，duration 是计划用时。
// resume 专门标记返回挂起工序的运动，完成后再切换模式。
type Motion = {
  from: Angles
  to: Angles
  elapsed: number
  duration: number
  grip: number
  endGrip: number
  resume: boolean
}

export class Simulator {
  // records 放偶尔变化的列表，state 放每帧都可能变化的量。分开后可按不同频率发送。
  records: Records = { queue: [], history: [], logs: [], poses: [] }
  state: Frame
  dirty = true
  private motion?: Motion
  private nextId = 1
  // saved? 表示允许省略参数。两条初始化路径分别对应恢复快照和第一次启动。
  constructor(saved?: Snapshot) {
    const now = Date.now()
    if (saved) {
      this.records = saved.records
      // 先展开旧属性，后写的同名属性覆盖旧值。保留姿态和故障，取消尚未完成的运动。
      this.state = { ...saved.state, running: false, moving: false, stepping: false, time: now, velocity: 0 }
      // 从现有任务中找到最大编号再加一。数组展开把每个编号作为 Math.max 的独立参数传入。
      this.nextId =
        Math.max(
          0,
          this.state.job?.id ?? 0,
          ...[...this.records.history, ...this.records.queue].map((j) => j.id),
        ) + 1
      this.log('已恢复上次工站快照，等待操作')
    } else {
      // 槽位和工序都从 0 开始。这里从首件第 4 段的 42% 开始，第一次打开就能看到夹持转运。
      const q = plan(0, 3, 0.42).q
      this.state = {
        time: now,
        seq: 0,
        mode: 'auto',
        running: true,
        fault: null,
        rate: 100,
        phase: 3,
        fraction: 0.42,
        slot: 0,
        q,
        grip: 1,
        tcp: forward(q),
        velocity: 0,
        power: 0.38,
        temperature: [36, 39, 37, 32, 33, 31],
        total: 0,
        moving: false,
        stepping: false,
        cycle: 1.25 + 0.52 + 1.18 + 2.32 * 0.42,
        job: { id: this.nextId++, name: '精密模组搬运', count: 0, target: 120, created: now },
      }
      this.log('仿真工站上线，载入内置搬运任务')
    }
  }
  // unshift 把新记录放在最前面。缩短 length 会移除末尾最旧的记录。
  log(body: string, level: Level = 'info') {
    this.records.logs.unshift({ time: Date.now(), level, body })
    this.records.logs.length = Math.min(this.records.logs.length, 300)
    this.dirty = true
  }
  // 暂停、急停和切模式共用停止逻辑。保留 q、phase、fraction，才能从原处恢复。
  private halt() {
    this.state.running = false
    this.state.stepping = false
    this.motion = undefined
    this.state.moving = false
    this.state.velocity = 0
  }
  // 载入新任务从取料上方开始，清空的是当前周期和槽位。累计搬运量 total 跨任务保留。
  private load(job: Job | null, run: boolean) {
    const s = this.state
    this.halt()
    s.job = job
    s.slot = 0
    s.phase = 0
    s.fraction = 0
    s.cycle = 0
    Object.assign(s, plan(0, 0, 0))
    s.tcp = forward(s.q)
    s.running = run && !!job
    if (job) this.log('载入任务 #' + job.id + ' ' + job.name)
  }
  // 把结束时的任务复制进历史。队列用 push 入队、shift 出队，因此先创建的先执行。
  private finish(cancelled = false) {
    const s = this.state
    if (!s.job) return
    const result = cancelled ? '终止' : '完成'
    this.records.history.unshift({ ...s.job, ended: Date.now(), result })
    this.records.history.length = Math.min(100, this.records.history.length)
    this.log('任务 #' + s.job.id + ' ' + s.job.name + ' 已' + result, cancelled ? 'warn' : 'info')
    this.load(this.records.queue.shift() ?? null, !cancelled)
  }
  // 先检查目标，再创建运动计划。只有 tick 会逐步执行它，指令处理期间不用阻塞等待。
  private move(q: Angles | null, grip: number, resume = false) {
    const s = this.state
    if (!q) return '目标超出可达范围，请调整位置'
    if (!resume && grip === s.grip && q.every((v, i) => v === s.q[i])) return
    // 普通示教沿关节角插值路径取 24 个样本检查。返回自动工序和从低位回撤有例外。
    // 这里检查若干关键点，不能据此断言整条机械臂在连续运动中没有碰撞。
    if (!resume && !(q === HOME && !validPose(s.q))) {
      for (let i = 1; i <= 24; i++) {
        if (!validPose(blend(s.q, q, i / 24))) return '触及关节限位或工装保护区，请先回到示教原点'
      }
    }
    // 六轴共用一段时间，让跨度最大的轴决定基准时长。72 的单位是度每秒。
    // 后面还有平滑曲线和倍率，实际瞬时角速度可以超过这个基准。
    const seconds = Math.max(...q.map((v, i) => Math.abs(v - s.q[i]))) / 72
    this.motion = {
      from: s.q,
      to: q,
      elapsed: 0,
      duration: Math.max(0.16, seconds, Math.abs(grip - s.grip) * 0.32),
      grip: s.grip,
      endGrip: grip,
      resume,
    }
    s.moving = true
  }
  // 按优先级读下面的提前返回。先处理故障和复位，再检查锁定，最后区分自动与手动。
  // TypeScript 类型在运行时会被擦除，所以来自 WebSocket 的参数仍需检查。
  command(cmd: Cmd): string | undefined {
    const s = this.state,
      r = this.records
    if (!cmd || typeof cmd.type !== 'string') return '指令格式错误'
    // 先停止运动再记下故障。即使正在示教或已有其他故障，急停仍可生效。
    if (cmd.type === 'fault') {
      if (!Object.hasOwn(faults, cmd.value) || typeof cmd.value !== 'string') return '未知故障'
      if (s.fault && cmd.value !== 'estop') return '请先复位已有故障'
      this.halt()
      s.fault = cmd.value
      this.log(faults[cmd.value], 'error')
      return
    }
    // 复位只解除锁定，不设置 running。需要操作员再次明确启动。
    if (cmd.type === 'reset') {
      if (!s.fault) return '当前无故障'
      s.fault = null
      this.log('仿真故障已复位，等待操作', 'warn')
      return
    }
    if (s.fault) return '工站故障锁定，请先复位'
    if (cmd.type === 'pause') {
      this.halt()
      this.log('暂停运动', 'warn')
      return
    }
    if (cmd.type === 'rate') {
      if (!Number.isInteger(cmd.value) || cmd.value < 10 || cmd.value > 150) return '倍率范围为 10% 至 150%'
      s.rate = cmd.value
      this.log('速度倍率调整至 ' + s.rate + '%')
      return
    }
    // 前面的暂停和故障仍可打断运动。后面的新目标需要等本次运动结束，避免覆盖过渡起点。
    if (s.moving) return '正在运动，请稍后操作'
    // 切到手动时保留自动工序坐标。切回来时用同一个 plan 重新计算挂起姿态。
    if (cmd.type === 'mode') {
      if (cmd.value === s.mode) return
      if (cmd.value === 'manual') {
        this.halt()
        s.mode = 'manual'
        this.log('进入手动示教，自动任务已挂起')
        if (!validPose(s.q)) return this.move(HOME, 0)
        return
      }
      if (cmd.value !== 'auto') return '模式无效'
      const pose = plan(s.slot, s.phase, s.fraction)
      return this.move(pose.q, pose.grip, true)
    }
    // trim 可识别纯空格名称。target 必须是整数，避免出现搬运半件的任务。
    if (cmd.type === 'create') {
      if (
        typeof cmd.name !== 'string' ||
        !cmd.name.trim() ||
        cmd.name.length > 24 ||
        !Number.isInteger(cmd.target) ||
        cmd.target < 1 ||
        cmd.target > 9999
      )
        return '任务名限 1–24 字，数量限 1–9999 件'
      if (r.queue.length >= 20) return '最多可排队 20 项任务'
      const job = {
        id: this.nextId++,
        name: cmd.name.trim(),
        target: cmd.target,
        count: 0,
        created: Date.now(),
      }
      if (!s.job && s.mode === 'auto') this.load(job, false)
      else {
        r.queue.push(job)
        this.log('加入队列 #' + job.id + ' ' + job.name)
      }
      return
    }
    if (cmd.type === 'removeJob') {
      const i = r.queue.findIndex((j) => j.id === cmd.value)
      if (i === -1) return '排队任务不存在'
      this.log('移除排队任务 #' + r.queue.splice(i, 1)[0].id, 'warn')
      return
    }
    if (cmd.type === 'run' || cmd.type === 'skip' || cmd.type === 'step') {
      if (s.mode !== 'auto' || !s.job) return '请在自动模式加载任务'
      if (cmd.type === 'skip') this.finish(true)
      else {
        if (s.running) return '任务已在运行'
        s.stepping = cmd.type === 'step'
        s.running = true
        this.log((s.stepping ? '单步执行 #' : '启动任务 #') + s.job.id)
      }
      return
    }
    if (s.mode !== 'manual') return '请切换到手动示教'
    switch (cmd.type) {
      // 两类点动共用轴号与步长检查。关节有六个分量，坐标只有 X、Y、Z 三个分量。
      case 'joint':
      case 'cartesian': {
        const joint = cmd.type === 'joint'
        if (
          !Number.isInteger(cmd.axis) ||
          cmd.axis < 0 ||
          cmd.axis >= (joint ? 6 : 3) ||
          !Number.isFinite(cmd.delta) ||
          Math.abs(cmd.delta) > (joint ? 15 : 0.1)
        )
          return '步长或轴编号错误'
        if (joint) {
          // 复制后再改目标角，否则起点也会被改动，动画会直接跳到终点。
          const q: Angles = [...s.q]
          q[cmd.axis] += cmd.delta
          return this.move(q, s.grip)
        }
        if (
          Math.abs(s.q[3]) > 0.01 ||
          Math.abs(s.q[1] + s.q[2] + s.q[4] - 180) > 0.01 ||
          Math.abs(s.q[0] + s.q[5]) > 0.01
        )
          return '坐标点动需要竖直夹姿，请先回到示教原点'
        // 坐标点动先改 TCP 位置，再用逆运动学求出目标角。delta 在这里用米表示。
        const p: Vec = [...s.tcp]
        p[cmd.axis] += cmd.delta
        return this.move(inverse(p), s.grip)
      }
      case 'home':
        return this.move(HOME, 0)
      case 'grip':
        if (cmd.value !== 0 && cmd.value !== 1) return '夹爪参数无效'
        return this.move(s.q, cmd.value)
      // 示教点需要同时保存关节角与夹持量。只存 TCP 会丢失腕部朝向。
      case 'save':
        if (
          typeof cmd.name !== 'string' ||
          !cmd.name.trim() ||
          cmd.name.length > 16 ||
          r.poses.length >= 12 ||
          !validPose(s.q)
        )
          return '名称限 1–16 字，最多保存 12 个有效点位'
        r.poses.push({ name: cmd.name.trim(), q: [...s.q], grip: s.grip })
        this.log('保存示教点 ' + cmd.name)
        return
      case 'removePose':
      case 'recall': {
        const pose = r.poses[cmd.value]
        if (!Number.isInteger(cmd.value) || !pose) return '点位不存在'
        if (cmd.type === 'recall') return this.move(pose.q, pose.grip)
        r.poses.splice(cmd.value, 1)
        this.log('删除示教点 ' + pose.name, 'warn')
        return
      }
      default:
        return '未知指令'
    }
  }
  // 自动模式的一步。dt 已乘过倍率，单位为仿真秒。fraction 只是当前段的完成比例。
  private advance(dt: number) {
    const s = this.state
    const stepping = s.stepping
    s.cycle += dt
    // 先用旧段时长还原已走秒数。不同段时长不同，跨段时必须传递剩余秒数。
    let elapsed = s.fraction * phases[s.phase][1] + dt
    // 例如还差 5 ms 走完当前段，本步走 16 ms，那么下一段应该从 11 ms 开始。
    while (elapsed >= phases[s.phase][1]) {
      elapsed -= phases[s.phase][1]
      // 先加一再比较。走过第 8 段才算完整搬运一次，夹爪松开时还没有计件。
      if (++s.phase === phases.length && s.job) {
        s.total++
        s.job.count++
        this.log('任务 #' + s.job.id + ' 完成搬运 ' + s.job.count + ' / ' + s.job.target)
        if (s.job.count >= s.job.target) {
          this.finish()
          if (stepping) this.halt()
          return
        }
        s.phase = 0
        // 取余实现 0、1、2、3、0 的循环。回到 0 代表托盘已经换空。
        s.slot = (s.slot + 1) % 4
        s.cycle = elapsed
      }
      // 单步要精确停在下一段起点，因此舍弃跨过边界的余量。
      if (stepping) {
        this.halt()
        s.cycle -= elapsed
        elapsed = 0
        break
      }
    }
    s.fraction = elapsed / phases[s.phase][1]
    Object.assign(s, plan(s.slot, s.phase, s.fraction))
  }
  // 入口参数是实际用于积分的秒数。可在测试中调用 tick(1 / 60) 复现一个仿真步。
  tick(dt: number) {
    if (dt <= 0) return
    const s = this.state,
      old = s.q
    // 倍率只影响动作推进量。例如 50% 下运动进度减半，计算物理速度时分母仍用 dt。
    const step = (dt * s.rate) / 100
    if (s.running) this.advance(step)
    else if (this.motion) {
      const m = this.motion
      // 累计时间除以总时长得到进度。clamp 防止越过 1，smooth 让起步和停止更柔和。
      const t = smooth(clamp((m.elapsed += step) / m.duration))
      s.q = blend(m.from, m.to, t)
      s.grip = mix(m.grip, m.endGrip, t)
      // 最后一步直接采用目标值，消除浮点插值留下的微小尾差。
      if (t === 1) {
        s.q = m.to
        s.grip = m.endGrip
        this.halt()
        if (m.resume) {
          s.mode = 'auto'
          if (!s.job && this.records.queue.length) this.load(this.records.queue.shift()!, false)
          this.log('返回自动模式，等待启动')
        }
      }
    }
    // 关节角确定后统一计算 TCP。用新旧位置间的距离除以 dt 得到速度大小，单位 m/s。
    const tcp = forward(s.q)
    s.velocity = distance(tcp, s.tcp) / dt
    s.tcp = tcp
    // 下面是教学用负载估算。功率单位 kW，转动越快，附加功率越大。
    let power = s.fault?.length ? 0.04 : 0.16
    s.temperature = s.temperature.map((temp, i) => {
      const speed = Math.abs(s.q[i] - old[i]) / dt
      // 前三轴承担大臂运动，模拟系数较高。过载故障对第二轴另加温度偏移。
      const draw = s.fault ? 0 : (i < 3 ? 0.006 : 0.002) * speed
      power += draw
      const target = 27 + (s.fault ? 0 : 6) + draw * 56 + (s.fault === 'motor' && i === 1 ? 61 : 0)
      // 温度逐渐趋近目标。时间常数 15 秒，目标不变时约 15 秒走完温差的 63%。
      return mix(temp, target, 1 - Math.exp(-dt / 15))
    })
    s.power = power
    // time 给人看墙上时间，seq 用来判断前后顺序。即使暂停运动，采样序号也会前进。
    s.time = Date.now()
    s.seq++
  }
}
