// SVG 绘图。输入一串数值，先换算成屏幕坐标，再把坐标拼成一条路径。
import { useId } from 'react'
import { Activity, Boxes, Zap } from 'lucide-react'
import type { Frame } from '../shared/protocol'

export const colors = ['#2a60ff', '#f58b1b', '#10af91', '#a267eb', '#ef5378', '#11a6d0']
export function Plot({
  data,
  color,
  range,
  small = false,
}: {
  data: number[]
  color: string
  range: [number, number]
  small?: boolean
}) {
  // 渐变色在 SVG 中通过 id 引用。每个实例都要有独立 id，避免多张图串色。
  const id = 'plot' + useId()
  const h = small ? 58 : 152,
    w = small ? 135 : 480
  const span = range[1] - range[0] || 1
  // 数据点远多于可显示宽度时按间隔抽样。只减少绘制的点，原始回放数据仍然保留。
  const step = Math.max(1, Math.ceil(data.length / (w * 1.3)))
  // 从末尾反向计算间隔，保证最后一个点总是最新值。简单间隔采样可能遗漏极短的峰值。
  const pts = data.filter((_, i) => (data.length - 1 - i) % step === 0)
  const y = (v: number) => Math.max(2, h - 4 - ((v - range[0]) / span) * (h - 9))
  // 路径首点 M 表示落笔位置，后续 L 表示直线连接。横轴按序号等距排列。
  const path = pts
    .map(
      (v, i) =>
        (i === 0 ? 'M' : 'L') +
        (3 + ((w - 8) * i) / Math.max(1, pts.length - 1)).toFixed(1) +
        ' ' +
        y(v).toFixed(2),
    )
    .join(' ')
  return (
    <svg
      className={small ? 'mini-plot' : 'plot'}
      viewBox={'0 0 ' + w + ' ' + h}
      preserveAspectRatio="none"
      aria-hidden
    >
      <defs>
        <linearGradient id={id} x1="0" y1="0" x2="0" y2="1">
          <stop stopColor={color} stopOpacity=".23" />
          <stop offset="1" stopColor={color} stopOpacity=".015" />
        </linearGradient>
      </defs>
      {!small &&
        [0.05, 0.35, 0.65, 0.95].map((v) => (
          <path key={v} d={'M0 ' + h * v + 'H' + w} stroke="#e3e8f0" strokeDasharray="4 4" />
        ))}
      {pts.length > 1 && (
        <>
          <path d={path + ' L' + (w - 5) + ' ' + h + 'H3Z'} fill={'url(#' + id + ')'} />
          <path
            d={path}
            stroke={color}
            strokeWidth={small ? 1.8 : 2}
            vectorEffect="non-scaling-stroke"
            fill="none"
            strokeLinejoin="round"
            strokeLinecap="round"
          />
          <circle
            cx={w - 5}
            cy={y(pts[pts.length - 1])}
            r="3.2"
            fill={color}
            stroke="white"
            strokeWidth="1"
          />
        </>
      )}
    </svg>
  )
}
// 概览卡片把显示值与历史序列分开。数字做小数格式化，曲线仍然使用原始数值。
export function Metrics({ s, samples }: { s: Frame; samples: Frame[] }) {
  const rows = [
    {
      Icon: Activity,
      name: '末端速度',
      val: s.velocity.toFixed(2),
      unit: 'm/s',
      data: samples.map((f) => f.velocity),
      max: 1,
    },
    {
      Icon: Zap,
      name: '实时功率',
      val: s.power.toFixed(2),
      unit: 'kW',
      data: samples.map((f) => f.power),
      max: 0.8,
    },
    { Icon: Boxes, name: '累计搬运', val: s.total, unit: '件', data: samples.map((f) => f.total), max: 1 },
  ]
  return (
    <div className="card metrics">
      {rows.map(({ Icon, name, val, unit, data, max }, i) => {
        const last = data.slice(i === 2 ? -1250 : -380)
        return (
          <div key={name} className="metric" style={{ '--tone': colors[i] } as React.CSSProperties}>
            <div>
              <span className="metric-key">
                <Icon size={16} />
                {name}
              </span>
              <div className="metric-val">
                {val}
                <small>{unit}</small>
              </div>
            </div>
            <Plot
              small
              data={last}
              color={colors[i]}
              range={[i === 2 ? Math.max(0, last[0] - 1) : 0, Math.max(max, ...last) * 1.06]}
            />
          </div>
        )
      })}
    </div>
  )
}
