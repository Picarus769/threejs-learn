// 端到端测试。一个浏览器负责模拟用户点击，另一个 WebSocket 客户端独立核对服务状态。
import { chromium } from 'playwright-core'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { existsSync, mkdtempSync, readFileSync, unlinkSync, rmdirSync, mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { strict as assert } from 'node:assert'
import { WebSocket } from 'ws'
import type { Frame } from '../shared/protocol'

const port = Number(process.env.E2E_PORT || 54971)
const url = 'http://127.0.0.1:' + port
// 使用随机临时目录，测试中的终止任务、故障注入不会覆盖日常的工站记录。
const storage = mkdtempSync(join(tmpdir(), 'axis-e2e-'))
const out = '.local/e2e'
mkdirSync(out, { recursive: true })
if (!existsSync('dist/index.html')) throw new Error('先运行 npm run build')
// 用当前 Node 可执行文件启动子进程。独立端口和数据目录通过环境变量传递。
async function start() {
  const child = spawn(process.execPath, ['--import', 'tsx', 'server/index.ts'], {
    env: { ...process.env, PORT: String(port), SIM_DATA_DIR: storage },
    stdio: ['ignore', 'pipe', 'inherit'],
    windowsHide: true,
  })
  // 同时等待首次服务输出和提前退出两种结果，先发生的决定启动是否继续。
  await Promise.race([
    once(child.stdout, 'data'),
    once(child, 'exit').then(() => {
      throw Error('测试服务启动失败')
    }),
  ])
  return child
}
const browser = await chromium.launch({
  ...(process.env.CHROME_PATH
    ? { executablePath: process.env.CHROME_PATH }
    : existsSync(chromium.executablePath())
      ? { executablePath: chromium.executablePath() }
      : { channel: 'chrome' }),
  args: ['--enable-unsafe-swiftshader'],
})
let server = await start()
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
page.setDefaultTimeout(18000)
const errors: string[] = []
page.on('pageerror', (e) => errors.push(e.message))
// 按角色和可访问名称查找按钮，方便像用户一样定位控件，不依赖样式类名。
const button = (name: string) => page.getByRole('button', { name, exact: true })
const click = (name: string) => button(name).click()
const nav = (name: string) => page.getByRole('link', { name, exact: true }).click()
const shot = (name: string) => page.screenshot({ path: out + '/' + name + '.png', fullPage: true })
// 运动与网络消息都有延迟。每隔 100 ms 检查条件，满足就立即继续，超时则报错。
async function waitFor(check: () => boolean) {
  for (let i = 0; i < 150; i++) {
    if (check()) return
    await sleep(100)
  }
  throw Error('状态未到达')
}
let socket: WebSocket | undefined
try {
  await page.goto(url)
  await button('暂停运行').waitFor()
  let state: Frame | undefined
  socket = new WebSocket(url.replace('http', 'ws') + '/ws', { origin: url })
  socket.on('message', (raw) => {
    const msg = JSON.parse(raw.toString())
    if (msg.type === 'frame') state = msg.data
  })
  await waitFor(() => !!state?.running)
  await page.locator('canvas').waitFor()
  await waitFor(() => state?.phase === 3 && state.fraction > 0.17 && state.fraction < 0.95)
  await shot('twin')
  await click('暂停运行')
  await waitFor(() => !!state && !state.running)
  const phase = state!.phase
  await click('单步')
  await waitFor(() => state?.phase !== phase && !state?.running)
  await page.getByTitle('图层设置').click()
  const glbPromise = page.waitForEvent('download')
  await click('导出模型 GLB')
  const glb = await glbPromise
  await glb.saveAs(out + '/AXIS-AR6.glb')
  // GLB 的开头记录文件标记、版本和总字节数。读取 JSON 块后再检查导出的关节层级。
  const binary = readFileSync(out + '/AXIS-AR6.glb')
  assert.equal(binary.readUInt32LE(0), 0x46546c67)
  assert.equal(binary.readUInt32LE(4), 2)
  assert.equal(binary.readUInt32LE(8), binary.byteLength)
  const doc = JSON.parse(binary.subarray(20, 20 + binary.readUInt32LE(12)).toString())
  assert.equal(doc.nodes.filter((node: { name?: string }) => /^J[1-6]_/.test(node.name ?? '')).length, 6)
  assert.ok(doc.nodes.some((node: { name?: string }) => node.name === 'TCP'))
  console.log('通过：二进制 glTF 文件头、六关节与 TCP 节点')
  await page.getByTitle('图层设置').click()
  await page.getByLabel('地面网格').uncheck()
  await page.getByTitle('图层设置').click()
  await page.getByTitle('全屏查看').click()
  await page.keyboard.press('Escape')
  await page.getByTitle('全屏查看').waitFor()
  const png = page.waitForEvent('download')
  await page.getByTitle('保存场景截图').click()
  assert.ok((await png).suggestedFilename().endsWith('.png'))
  console.log('通过：WebGL、跨客户端、单步、视口与截图')
  await click('手动示教')
  await button('示教原点').waitFor()
  await click('示教原点')
  await waitFor(
    () =>
      state?.mode === 'manual' && !state.moving && Math.abs(state.tcp[0] - 1.03) < 1e-5 && state.grip === 0,
  )
  await page.getByTitle('底座回转增大').click()
  await waitFor(() => !!state && state.q[0] > 10.8 && !state.moving)
  await page.getByPlaceholder('输入示教点名称').fill('测试点')
  await click('保存')
  await page.locator('select').first().getByText('测试点').waitFor({ state: 'attached' })
  await click('调用')
  await click('坐标点动')
  await shot('manual')
  await click('自动模式')
  await button('启动运行').waitFor()
  await click('启动运行')
  await click('紧急停止')
  await waitFor(() => state?.fault === 'estop' && !state.running)
  await click('故障复位')
  await click('轨迹回放')
  await page.getByRole('slider', { name: '回放进度' }).waitFor()
  await click('返回实时')
  console.log('通过：点动、示教、急停与历史回放')
  await nav('任务管理')
  await page.getByPlaceholder(/例如/).fill('入库测试')
  await page.getByRole('spinbutton').fill('2')
  await click('加入队列')
  await page.getByRole('cell', { name: '入库测试' }).waitFor()
  await shot('tasks')
  page.on('dialog', (dialog) => dialog.accept())
  await click('终止任务')
  await waitFor(() => state?.job?.name === '入库测试' && !state?.running)
  await click('启动任务')
  await nav('事件日志')
  await click('驱动器过载')
  await waitFor(() => state?.fault === 'motor')
  await shot('events')
  await click('故障复位')
  await nav('数据监测')
  await page.getByText('J3', { exact: true }).last().click()
  await page.getByText('J3 · 小臂俯仰').waitFor()
  const download = page.waitForEvent('download')
  await click('导出 CSV')
  const csv = readFileSync((await (await download).path())!, 'utf8')
  assert.ok(csv.includes('速度(m/s)') && csv.split('\n').length > 20)
  await shot('data')
  console.log('通过：新建、队列切换、故障、CSV')
  await button('末端速度曲线回放').hover()
  assert.equal(await page.locator('.cross').count(), 3)
  await click('末端速度曲线回放')
  await page.getByRole('slider', { name: '回放进度' }).waitFor()
  await click('返回实时')
  console.log('通过：三图联动与曲线定位历史姿态')
  await button('启动运行').waitFor()
  await sleep(800)
  socket.close()
  server.kill()
  await page.getByText('重连中').waitFor()
  server = await start()
  await page.getByText('仿真在线').waitFor()
  await page.getByText('入库测试').waitFor()
  await click('启动运行')
  for (const [width, height] of [
    [1366, 768],
    [1024, 768],
    [390, 844],
  ]) {
    await page.setViewportSize({ width, height })
    await sleep(600)
    await shot('screen-' + width)
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width)
  }
  await nav('数据监测')
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 390)
  await shot('mobile-data')
  assert.deepEqual(errors, [])
  console.log('通过：快照恢复、重连、响应式布局与无页面异常')
} catch (e) {
  console.error(await page.locator('body').innerText())
  await shot('failure')
  throw e
} finally {
  socket?.terminate()
  await browser.close()
  server.kill()
  if (server.exitCode === null && server.signalCode === null) await once(server, 'exit')
  for (const file of ['station.json', 'station.json.tmp'])
    if (existsSync(join(storage, file))) unlinkSync(join(storage, file))
  rmdirSync(storage)
}
