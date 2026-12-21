// 浏览器和 Node 共用的数据字典。interface 描述对象形状，联合类型用竖线列出可选情况。
import type { Angles, Vec } from './arm'
// count 表示已完成件数，target 表示目标件数。ended 和 result 带问号，任务结束前允许缺省。
export interface Job {
  id: number
  name: string
  count: number
  target: number
  created: number
  ended?: number
  result?: '完成' | '终止'
}
export type Level = 'info' | 'warn' | 'error'
export interface Log {
  time: number
  level: Level
  body: string
}
export type Fault = 'estop' | 'sensor' | 'motor'
export const faults = {
  estop: '急停已触发',
  sensor: '取料光电传感器异常',
  motor: '关节驱动器过载',
}
export type Mode = 'auto' | 'manual'
// 一次采样的完整状态。time 是毫秒时间戳，seq 是仿真步序号。两者分别用于回放和排序。
export interface Frame {
  time: number
  seq: number
  mode: Mode
  // running 表示自动工序在运行。手动过渡使用 moving，所以 running 为 false 时设备仍可能运动。
  running: boolean
  fault: Fault | null
  rate: number
  // 工序和槽位从零编号。fraction 为当前工序内的比例，范围是 0 到 1。
  phase: number
  fraction: number
  slot: number
  // 关节角用度，夹持量从张开 0 到闭合 1，TCP 是以米表示的三维位置。
  q: Angles
  grip: number
  tcp: Vec
  // 速度为米每秒，功率为千瓦，温度数组按 J1 至 J6 排列，单位摄氏度。
  velocity: number
  power: number
  temperature: number[]
  total: number
  job: Job | null
  moving: boolean
  stepping: boolean
  cycle: number
}
export interface Records {
  queue: Job[]
  history: Job[]
  logs: Log[]
  poses: { name: string; q: Angles; grip: number }[]
}
// 浏览器发给服务器的操作。type 决定额外字段。例如 joint 需要轴号和增量，pause 无需其他参数。
export type Cmd =
  | { type: 'pause' | 'run' | 'reset' | 'home' | 'skip' | 'step' }
  | { type: 'rate' | 'grip' | 'recall' | 'removePose' | 'removeJob'; value: number }
  | { type: 'fault'; value: Fault }
  | { type: 'mode'; value: Mode }
  | { type: 'joint' | 'cartesian'; axis: number; delta: number }
  | { type: 'save'; name: string }
  | { type: 'create'; name: string; target: number }
// 服务器发给浏览器的消息。frame 是采样，records 是列表，ack 是指令回执，pong 是心跳响应。
export type Packet =
  | { type: 'frame'; data: Frame }
  | { type: 'records'; data: Records }
  | { type: 'ack'; id: number; error?: string }
  | { type: 'pong'; time: number }
export const round = (n: number, d = 1) => Number(n.toFixed(d))
