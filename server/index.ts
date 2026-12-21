// Node 服务入口。按启动、HTTP 请求、WebSocket 消息、定时推进四条路径读。
// 下面的函数大多是注册回调，只有对应事件发生时才执行函数体。
import { createServer } from 'node:http'
import {
  existsSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
  renameSync,
  createReadStream,
  statSync,
} from 'node:fs'
import { resolve, extname, sep } from 'node:path'
import { WebSocketServer, WebSocket } from 'ws'
import type { Packet } from '../shared/protocol'
import { Simulator } from './simulator'

// npm run dev 传入 --dev。环境变量来自启动终端，端口读出来是字符串，要转为数字。
const dev = process.argv.includes('--dev')
const port = Number(process.env.PORT || 5173)
// resolve 把相对路径变成绝对路径。测试用另一个目录，避免改动日常演示的任务。
const dir = resolve(process.env.SIM_DATA_DIR || '.data')
const file = resolve(dir, 'station.json')
mkdirSync(dir, { recursive: true })
// 整个进程只创建一个 Simulator。所有浏览器共享这个对象，所以 A 暂停，B 也会看到停机。
// 同步读取在启动时完成。文件不存在时传 undefined，让构造函数生成第一批工件。
const sim = new Simulator(existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : undefined)

const dist = resolve('dist')
// 浏览器依靠 Content-Type 判断内容类型。模块脚本若被当成 HTML 返回，会加载失败。
const mime: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.woff2': 'font/woff2',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
}
if (!dev && !existsSync(resolve(dist, 'index.html'))) throw new Error('请先运行 npm run build')
// 开发时把 Vite 当作中间件挂在已有服务上。这样页面和消息连接共用端口。
// 动态 import 只在开发分支执行，生产模式直接读构建结果。
const vite = dev
  ? await (
      await import('vite')
    ).createServer({
      server: {
        middlewareMode: true,
        hmr: false,
        fs: { deny: ['**/.data/**', '**/.test-*/**', '**/.git/**', '**/.env*'] },
      },
      appType: 'spa',
    })
  : null
// req 表示浏览器发来的请求，res 用来写回响应。每个分支完成后 return，避免重复响应。
const server = createServer((req, res) => {
  // 只取路径部分。例如 /health?time=1 仍会进入健康检查。
  const path = new URL(req.url || '/', 'http://localhost').pathname
  if (path === '/health') {
    res.setHeader('Content-Type', 'application/json')
    res.end(JSON.stringify({ ok: true, seq: sim.state.seq, clients: ws.clients.size }))
    return
  }
  if (vite) return vite.middlewares(req, res)
  // 前缀点把 /assets/... 变成相对路径。再检查解析后的路径以 dist 加目录分隔符开头，
  // 防止把相邻的 dist-old 目录也当成构建目录。
  const target = resolve(dist, '.' + (path === '/' ? '/index.html' : path))
  if (!target.startsWith(dist + sep) || !existsSync(target) || !statSync(target).isFile()) {
    res.writeHead(404).end()
    return
  }
  res.setHeader('Content-Type', mime[extname(target)] || 'application/octet-stream')
  // 通过流分块发送文件，避免一次性把整个资源读进内存。
  createReadStream(target).pipe(res)
})
// noServer 表示借用上面的 HTTP 服务器。maxPayload 限制单条入站消息的字节数。
const ws = new WebSocketServer({ noServer: true, maxPayload: 4096 })
// 浏览器先发送 HTTP 升级请求。这里检查路径和本机来源，再把底层连接交给 ws。
// 这些检查用于本地仿真，不能替代用户鉴权。
server.on('upgrade', (req, socket, head) => {
  if (
    req.url !== '/ws' ||
    req.headers.origin !== 'http://' + req.headers.host ||
    !['localhost', '127.0.0.1'].includes((req.headers.host || '').split(':')[0])
  )
    return socket.destroy()
  ws.handleUpgrade(req, socket, head, (client) => ws.emit('connection', client, req))
})
// 单发只面向一个客户端，例如下发初始状态和命令回执。OPEN 表示连接已建立。
function send(client: WebSocket, packet: Packet) {
  if (client.readyState === WebSocket.OPEN) client.send(JSON.stringify(packet))
}
// 所有人看同一份数据，先序列化一次再遍历连接。bufferedAmount 是待发送字节数。
// 积压达到 64 KiB 时跳过本次广播。下一份完整运动帧可以独立使用。
function broadcast(packet: Packet) {
  const str = JSON.stringify(packet)
  for (const c of ws.clients) if (c.readyState === WebSocket.OPEN && c.bufferedAmount < 65536) c.send(str)
}
let unsaved = false
// 先写临时文件，写完再改名，降低中途退出留下半份 JSON 的风险。
// 同步写入会阻塞事件循环，因此这里只保存有上限的小型快照。
function save() {
  const temp = file + '.tmp'
  writeFileSync(temp, JSON.stringify({ state: sim.state, records: sim.records }))
  renameSync(temp, file)
  unsaved = false
}
// 新页面需要马上知道当前姿态和任务列表，不能等到下一次任务变化才显示。
ws.on('connection', (client) => {
  client.on('error', () => client.terminate())
  sim.state.time = Date.now()
  send(client, { type: 'frame', data: sim.state })
  send(client, { type: 'records', data: sim.records })
  // raw 是传输层收到的原始数据。JSON.parse 只负责解析，业务合法性由 command 继续检查。
  client.on('message', (raw) => {
    try {
      const { id, cmd, ping } = JSON.parse(raw.toString())
      // 心跳原样带回浏览器的计时值，客户端用自己的时钟算往返耗时，避免两台时钟的偏差。
      if (typeof ping === 'number') return send(client, { type: 'pong', time: ping })
      if (!Number.isSafeInteger(id)) return
      // 命令成功返回 undefined，失败返回中文原因。ack 的 id 与请求对应。
      // 例如调用示教点时，收到成功回执代表开始处理，运动完成还要看 moving。
      const error = sim.command(cmd)
      send(client, { type: 'ack', id, error })
      if (!error) unsaved = true
    } catch {
      client.close(1007, 'Invalid packet')
    }
  })
  // 最后一个观察者离开时保存现场。后面的定时器也会暂停推进，避免无人查看时耗尽任务。
  client.on('close', () => {
    if (!ws.clients.size) save()
  })
})
let last = performance.now(),
  ticks = 0,
  lastSave = 0,
  remainder = 0
// 固定步长的单位是秒。把仿真本身和操作系统唤醒定时器的频率分开。
const step = 1 / 60
setInterval(() => {
  const now = performance.now()
  // performance.now() 返回毫秒。除以 1000 后最多接收 0.1 秒，防止休眠唤醒后长时间补算。
  const dt = Math.min(0.1, (now - last) / 1000)
  last = now
  if (!ws.clients.size) return
  // 把不足一步的时间留到下次。比如累计过了 40 ms，可以算两步，还剩约 6.67 ms。
  remainder += dt
  while (remainder >= step) {
    sim.tick(step)
    remainder -= step
    // 每三步发一帧，理想情况下每秒 60 ÷ 3 = 20 帧。这个频率与显示器刷新率无关。
    if (++ticks % 3 === 0) broadcast({ type: 'frame', data: sim.state })
  }
  // dirty 说明低频列表有变动。广播后清除标记，避免每帧都传几百条日志。
  if (sim.dirty) {
    broadcast({ type: 'records', data: sim.records })
    sim.dirty = false
    unsaved = true
  }
  // 距上次保存超过 350 ms 且有更新就写盘。即使没有新命令，也会约每 5 秒保存运动进度。
  if ((unsaved && now - lastSave > 350) || now - lastSave > 5000) {
    save()
    lastSave = now
  }
}, 10)
// Ctrl+C 通常会触发 SIGINT。正常退出前再写一次，进程被强制结束时不能保证执行。
for (const signal of ['SIGTERM', 'SIGINT'])
  process.on(signal, () => {
    save()
    process.exit(0)
  })
server.listen(port, '127.0.0.1', () => console.log('AXIS Robotics  http://127.0.0.1:' + port))
