// 连接层。把来自服务器的高频数据分成三种用途。
// live 供 Three.js 读取最新姿态，frame 供 React 刷新数字，buffer 供曲线和回放使用。
import { useEffect, useRef, useState } from 'react'
import type { Cmd, Frame, Packet, Records } from '../shared/protocol'

export const formatTime = (time: number) => new Date(time).toLocaleTimeString('zh-CN', { hour12: false })
export const formatDate = (time: number) =>
  new Date(time).toLocaleDateString('zh-CN') + ' ' + formatTime(time)
// CSV 用逗号分列，换行分行。这里在浏览器内生成下载文件，无需把数据再上传一次。
export function csv(file: string, rows: (string | number)[][]) {
  // 字段中的双引号需要写两次。给可能被表格软件解释成公式的字符串加前缀，数值保留原类型。
  const quote = (v: number | string) =>
    '"' + (typeof v === 'string' && /^[=+@\-\s]/.test(v) ? "'" : '') + String(v).replaceAll('"', '""') + '"'
  // BOM 帮助表格软件识别 UTF-8 中文。临时对象地址用完后释放，避免一直占用内存。
  const blob = new Blob(['\ufeff' + rows.map((row) => row.map(quote).join(',')).join('\r\n')], {
    type: 'text/csv;charset=utf-8',
  })
  const link = document.createElement('a')
  link.href = URL.createObjectURL(blob)
  link.download = file + '-' + Date.now() + '.csv'
  link.click()
  setTimeout(() => URL.revokeObjectURL(link.href), 1000)
}
export function useStation() {
  // 连接建立前还没有第一帧，所以初始值允许 undefined。App 收到它后才挂载数据面板。
  const [frame, setFrame] = useState<Frame>()
  const [records, setRecords] = useState<Records>({ poses: [], queue: [], history: [], logs: [] })
  // useRef 返回稳定的对象。写入 current 不会触发 React 渲染，动画循环仍能读到新值。
  const live = useRef<Frame | undefined>(undefined)
  const buffer = useRef<Frame[]>([])
  // 从数据页跳转到三维回放时，必须同时保存当时的数组和下标。实时窗口会继续移走旧帧。
  const inspection = useRef<{ frames: Frame[]; index: number } | undefined>(undefined)
  const [online, setOnline] = useState(false)
  const [latency, setLatency] = useState(0)
  const socket = useRef<WebSocket | undefined>(undefined)
  const serial = useRef(0)
  const [notice, setNotice] = useState('')
  // Map 以请求编号为键保存成功回调。即使有多个请求在等待，也能根据 ack.id 找到正确的操作。
  const replies = useRef(new Map<number, () => void>())
  const timer = useRef(0)
  // 新提示出现前要取消旧计时器，避免旧计时器提前关闭新提示。
  function toast(msg: string) {
    window.clearTimeout(timer.current)
    setNotice(msg)
    timer.current = window.setTimeout(() => setNotice(''), 3200)
  }
  // 从暂停按钮跟到这里。cmd 只描述意图，不直接修改 frame，界面最终以服务回传的状态为准。
  function send(cmd: Cmd, ok?: () => void) {
    const ws = socket.current
    if (!ws || ws.readyState !== WebSocket.OPEN || !online) {
      toast('连接已断开，指令未发送')
      return
    }
    // 先递增再使用，第一个请求编号为 1。只在提供了成功回调时才需要放进 Map。
    const id = ++serial.current
    if (ok) replies.current.set(id, ok)
    ws.send(JSON.stringify({ id, cmd }))
  }
  useEffect(() => {
    // 这些变量属于本次 effect 的闭包，跨重连保留。stopped 用来区分意外断线和主动卸载。
    let stopped = false,
      retry = 0,
      ping = 0,
      lastUI = 0,
      lastPacket = 0
    function connect() {
      // 沿用页面主机和端口，这样切换到测试端口时无需手改地址。当前本机服务使用 ws。
      const ws = new WebSocket((location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host + '/ws')
      socket.current = ws
      ws.onopen = () => {
        lastPacket = performance.now()
        // performance.now() 是相对计时，不受系统日期调整影响。收到任意消息都会刷新 lastPacket。
        const heartbeat = () => {
          if (performance.now() - lastPacket > 5500) return ws.close()
          if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ ping: performance.now() }))
        }
        heartbeat()
        ping = window.setInterval(heartbeat, 2000)
      }
      // 对照 shared/protocol.ts 阅读。type 是区分消息形状的标记，分支内 TypeScript 能推断出可用字段。
      ws.onmessage = (e) => {
        const p: Packet = JSON.parse(e.data)
        lastPacket = performance.now()
        if (p.type === 'frame') {
          setOnline(true)
          const prev = live.current
          live.current = p.data
          // 这里按时间顺序追加。序号回退可能来自服务重启，先清掉旧时间线，避免拼错两次会话。
          const samples = buffer.current
          if (samples.length && samples[samples.length - 1].seq >= p.data.seq) samples.length = 0
          samples.push(p.data)
          // 同时限制条数和时间。20 Hz × 60 秒约 1200 帧，1250 是额外的容量上限。
          while (samples.length > 1250 || samples[0].time < p.data.time - 60000) samples.shift()
          // 模式、故障、启停优先刷新。普通数值约每 90 ms 或更久刷新一次，减少 React 重绘。
          const changed =
            prev?.mode !== p.data.mode ||
            prev?.moving !== p.data.moving ||
            prev?.fault !== p.data.fault ||
            prev?.running !== p.data.running
          if (changed || lastPacket - lastUI >= 90 || !lastUI) {
            setFrame(p.data)
            lastUI = lastPacket
          }
        } else if (p.type === 'records') setRecords(p.data)
        else if (p.type === 'pong') setLatency(Math.max(1, Math.round(lastPacket - p.time)))
        else {
          // 回执失败只提示原因。成功时才执行对应回调，例如清空已提交的任务名称。
          if (p.error) toast(p.error)
          else replies.current.get(p.id)?.()
          replies.current.delete(p.id)
        }
      }
      // 断线后清除尚未确认的操作。重连只恢复订阅，避免重复执行点动或创建任务。
      ws.onclose = () => {
        clearInterval(ping)
        setOnline(false)
        replies.current.clear()
        if (!stopped) retry = window.setTimeout(connect, 1500)
      }
    }
    connect()
    return () => {
      // 先标记退出，再关闭连接。否则 close 回调可能在组件卸载后又启动一次重连。
      stopped = true
      clearInterval(ping)
      clearTimeout(retry)
      socket.current?.close()
    }
  }, [])
  return { frame, records, live, buffer, inspection, online, latency, notice, send, toast }
}
export type Station = ReturnType<typeof useStation>
