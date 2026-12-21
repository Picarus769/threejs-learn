// 运动学测试。先给定输入，再调用被测函数，最后由 assert 验证输出。断言失败时先检查单位和旋转顺序。
import assert from 'node:assert/strict'
import test from 'node:test'
import { Vector3, Group } from 'three'
import {
  ARM,
  RAD,
  inverse,
  forward,
  plan,
  transit,
  withinLimits,
  phases,
  distance,
  PICK,
  slots,
  type Angles,
  type Vec,
} from '../shared/arm'

test('全部 4 × 8 段轨迹可达、角度合法，动作交界处连续', () => {
  // 遍历 4 个槽位、8 个阶段，每个阶段包含起点和终点在内共 101 个采样。
  for (let slot = 0; slot < 4; slot++) {
    for (let i = 0; i < phases.length; i++) {
      for (let t = 0; t <= 100; t++) {
        const { q, grip } = plan(slot, i, t / 100)
        assert.ok(q && withinLimits(q))
        assert.ok(grip >= 0 && grip <= 1)
      }
      // 一个动作的终点必须与下一个动作的起点重合。最后一段通过取余回到第一段。
      const a = plan(slot, i, 1),
        b = plan(slot, (i + 1) % 8, 0)
      assert.ok(a.q.every((v, k) => Math.abs(v - b.q[k]) < 1e-8))
      assert.equal(a.grip, b.grip)
    }
  }
})
test('竖直夹持逆解经正解还原目标，拒绝不可达点', () => {
  // 逆解产生角度，正解再算回位置。用距离阈值比较，避免浮点尾差造成误报。
  const pts: Vec[] = [PICK, ...slots]
  slots.forEach((_, i) => {
    for (let j = 0; j <= 100; j++) pts.push(transit(i, j / 100))
  })
  for (const p of pts) {
    const q = inverse(p)!
    assert.ok(distance(p, forward(q)) < 1e-9)
    assert.ok(Math.abs(q[0] + q[5]) < 1e-9)
  }
  assert.equal(inverse([4, 4, 4]), null)
  assert.equal(inverse([0, 0, 0]), null)
})
test('含腕部翻滚的六轴正解与 Three.js 层级变换相符', () => {
  for (let i = 0; i < 100; i++) {
    const q: Angles = [i * 2 - 96, i - 43, 100 - i, 170 - i * 3, i - 50, 220 - i * 4]
    const [a, b, c, d, e, f] = q.map((n) => n * RAD)
    // 用独立的 Three.js 节点链核对手写公式。前六个节点对应关节，最后一个节点代表 TCP。
    const nodes = Array.from({ length: 7 }, () => new Group())
    for (let j = 0; j < 6; j++) nodes[j].add(nodes[j + 1])
    nodes[0].rotation.y = -a
    nodes[1].position.set(ARM.offset, ARM.shoulder, 0)
    nodes[1].rotation.z = Math.PI / 2 - b
    nodes[2].position.x = ARM.upper
    nodes[2].rotation.z = -c
    nodes[3].rotation.x = d
    nodes[4].position.x = ARM.fore
    nodes[4].rotation.z = -e
    nodes[5].rotation.x = f
    nodes[6].position.x = ARM.tool
    const p = nodes[6].getWorldPosition(new Vector3()).toArray()
    assert.ok(distance(p, forward(q)) < 1e-9)
  }
})
