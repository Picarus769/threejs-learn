// 状态机测试直接驱动仿真器，不必等待现实时间。每个用例创建独立实例，防止上一次任务污染下一次。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Simulator } from '../server/simulator'
import { HOME, phases, validPose, cycleSeconds } from '../shared/arm'
import type { Cmd } from '../shared/protocol'
// 把秒数换算成整数个仿真步。这样测试几十秒的搬运任务只需循环计算，无需真实等待。
const step = (sim: Simulator, duration: number) => {
  for (let i = 0; i < Math.round(duration * 60); i++) sim.tick(1 / 60)
}
// 测试辅助函数要求命令成功。如果测试的是非法指令，就直接检查 command 返回的错误。
function send(sim: Simulator, cmd: Cmd) {
  assert.equal(sim.command(cmd), undefined)
}
test('暂停锁定关节，单步仅推进到下一段，调速后节拍按倍率缩放', () => {
  const sim = new Simulator(),
    s = sim.state
  send(sim, { type: 'pause' })
  const before = [...s.q]
  step(sim, 3)
  assert.deepEqual(before, s.q)
  send(sim, { type: 'step' })
  step(sim, 4)
  assert.equal(s.phase, 4)
  assert.equal(s.fraction, 0)
  assert.equal(s.running, false)
  send(sim, { type: 'rate', value: 50 })
  send(sim, { type: 'run' })
  step(sim, cycleSeconds * 2)
  assert.equal(s.total, 1)
  assert.equal(s.slot, 1)
  assert.ok(Math.abs(s.phase + s.fraction - 4) < 0.02)
})
test('故障中断自动和手动运动，复位不自动启动', () => {
  const sim = new Simulator(),
    s = sim.state
  for (const fault of ['sensor', 'motor', 'estop'] as const) {
    send(sim, { type: 'fault', value: fault })
    const q = [...s.q]
    assert.ok(sim.command({ type: 'run' }))
    step(sim, 2)
    assert.deepEqual(s.q, q)
    send(sim, { type: 'reset' })
    assert.ok(!s.running)
  }
  send(sim, { type: 'mode', value: 'manual' })
  send(sim, { type: 'joint', axis: 0, delta: 10 })
  step(sim, 0.05)
  send(sim, { type: 'fault', value: 'estop' })
  const before = [...s.q]
  step(sim, 2)
  assert.deepEqual(before, s.q)
  assert.ok(!s.moving)
})
test('示教点读写和坐标点动，切回自动恢复原工步', () => {
  const sim = new Simulator(),
    s = sim.state
  const before = [...s.q]
  send(sim, { type: 'mode', value: 'manual' })
  send(sim, { type: 'home' })
  step(sim, 3)
  assert.deepEqual(s.q, HOME)
  const x = s.tcp[0]
  send(sim, { type: 'cartesian', axis: 0, delta: 0.02 })
  step(sim, 2)
  assert.ok(Math.abs(s.tcp[0] - x - 0.02) < 1e-8)
  send(sim, { type: 'save', name: '工位 A' })
  const pose = [...s.q]
  send(sim, { type: 'joint', axis: 3, delta: 10 })
  step(sim, 1)
  assert.ok(sim.command({ type: 'cartesian', axis: 1, delta: 0.01 }))
  send(sim, { type: 'recall', value: 0 })
  step(sim, 2)
  assert.deepEqual(s.q, pose)
  send(sim, { type: 'mode', value: 'auto' })
  step(sim, 3)
  assert.ok(s.q.every((n, i) => Math.abs(n - before[i]) < 1e-9))
  assert.ok(!s.running)
})
test('低位切换示教会退出夹持区域', () => {
  const sim = new Simulator()
  step(sim, 2.7)
  assert.ok(!validPose(sim.state.q))
  send(sim, { type: 'mode', value: 'manual' })
  step(sim, 3)
  assert.ok(validPose(sim.state.q))
  assert.deepEqual(sim.state.q, HOME)
})
test('任务 FIFO、满盘切换、结束与重载', () => {
  const sim = new Simulator(),
    s = sim.state
  send(sim, { type: 'create', name: '一', target: 5 })
  send(sim, { type: 'create', name: '二', target: 1 })
  send(sim, { type: 'skip' })
  assert.equal(s.job?.name, '一')
  assert.ok(!s.running)
  send(sim, { type: 'run' })
  step(sim, 4 * cycleSeconds + 0.2)
  assert.equal(s.slot, 0)
  assert.equal(s.job?.count, 4)
  // 先序列化再解析，模拟写盘与读盘。新实例不应共享旧实例的数组引用。
  const copy = new Simulator(JSON.parse(JSON.stringify({ records: sim.records, state: s })))
  assert.equal(copy.state.running, false)
  assert.equal(copy.state.job?.count, 4)
  step(sim, cycleSeconds)
  assert.equal(s.job?.name, '二')
  assert.ok(s.running)
  step(sim, cycleSeconds)
  assert.equal(s.job, null)
  assert.equal(s.total, 6)
  assert.equal(sim.records.history.length, 3)
  assert.ok(!s.running)
})
test('输入校验与日志上限', () => {
  const sim = new Simulator()
  for (const cmd of [
    { type: 'rate', value: 0 },
    { type: 'create', name: ' ', target: 1 },
    { type: 'fault', value: 'unknown' },
    { type: 'removeJob', value: 12 },
    { type: 'joint', delta: 5, axis: 9 },
  ]) {
    assert.ok(sim.command(cmd as Cmd))
  }
  for (let i = 0; i < 305; i++) sim.log(String(i))
  assert.equal(sim.records.logs.length, 300)
  assert.equal(sim.records.logs[0].body, '304')
  assert.equal(phases.length, 8)
})
