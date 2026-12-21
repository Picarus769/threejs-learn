// React 与 Three.js 的连接处。React 管菜单和历史索引，viewer 管画布和动画循环。
// 可以顺着 historic → ref.current → createViewer 的读取函数追踪一帧。
import { useEffect, useRef, useState } from 'react'
import {
  Camera,
  ChevronDown,
  Download,
  Expand,
  History,
  Layers as LayersIcon,
  Maximize,
  Minimize,
  Mouse,
  Pause,
  Play,
  Scan,
  X,
  Check,
} from 'lucide-react'
import type { Frame } from '../shared/protocol'
import { angles, createViewer, type Layers } from './scene/viewer'
import { formatTime, type Station } from './useStation'
import { Control, Status } from './Control'
import { Metrics } from './plots'

export function Twin({
  station,
  active,
  onTasks,
}: {
  station: Station
  active: boolean
  onTasks: () => void
}) {
  // 这个 ref 最终绑定在容器 div 上。React 完成挂载后，才能把 WebGL 画布添加到真实 DOM。
  const root = useRef<HTMLDivElement>(null)
  // ReturnType 直接取得工厂函数的返回类型，避免手写一份可能过期的相机与导出接口。
  const viewer = useRef<ReturnType<typeof createViewer> | undefined>(undefined)
  const [expand, setExpand] = useState(false)
  const [menu, setMenu] = useState('')
  const [fail, setFail] = useState(false)
  const [exporting, setExporting] = useState(false)
  // 导出器按需异步加载。finally 在成功和失败时都会执行，确保按钮恢复可用。
  async function downloadModel() {
    setMenu('')
    setExporting(true)
    try {
      await viewer.current!.exportModel()
      station.toast('已导出当前工站姿态')
    } catch (e) {
      console.error(e)
      station.toast('模型导出失败，请检查 WebGL 和下载权限')
    } finally {
      setExporting(false)
    }
  }
  const [layers, setLayers] = useState<Layers>({ path: true, grid: true, marks: true })
  const [view, setView] = useState('默认视角')
  // undefined 表示实时模式。进入回放后保存独立的样本数组，index 决定当前展示哪一帧。
  const [replay, setReplay] = useState<Frame[]>()
  const [index, seek] = useState(0)
  const [playing, play] = useState(false)
  const historic = replay?.[index]
  // 动画循环创建一次就会长期运行。通过同一个 ref 取最新图层、可见性和历史帧，避免一直读到初值。
  const ref = useRef({ active, layers, historic })
  ref.current = { active, layers, historic }
  const live = station.live
  useEffect(() => {
    if (!root.current) return
    try {
      // 传的是读取函数，渲染时才决定使用实时帧还是历史帧。隐藏页面返回 undefined 让场景跳过绘制。
      viewer.current = createViewer(
        root.current,
        () => (ref.current.active ? (ref.current.historic ?? live.current) : undefined),
        () => ref.current.layers,
      )
    } catch (error) {
      console.error(error)
      setFail(true)
    }
    const esc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setMenu('')
        setExpand(false)
      }
    }
    document.addEventListener('keydown', esc)
    return () => {
      // 卸载时同时停止动画、移除控件并释放 GPU 资源。删除 DOM 元素本身不会完成这些操作。
      viewer.current?.dispose()
      document.removeEventListener('keydown', esc)
    }
  }, [live])
  useEffect(() => {
    viewer.current?.redraw()
  }, [layers, active, expand])
  useEffect(() => {
    // 离开工站或发生实时故障时退出回放，让用户能及时看到真实设备状态。
    if (!active || station.frame?.fault) {
      play(false)
      setReplay(undefined)
      setExpand(false)
    } else if (station.inspection.current) {
      const { frames, index } = station.inspection.current
      station.inspection.current = undefined
      setReplay(frames)
      seek(index)
      play(false)
    }
  }, [active, station.frame?.fault, station.inspection])
  useEffect(() => {
    if (!playing || !replay) return
    let id = 0
    let i = index
    // 建立播放时钟与记录时间戳的偏移。暂停后再播放时从当前索引重新计算偏移。
    const start = performance.now() - replay[i].time
    function next() {
      // 一次浏览器刷新可能跨过多条采样。循环找到此刻应显示的最后一条，避免播放速度依赖屏幕帧率。
      while (i < replay!.length - 1 && replay![i + 1].time <= performance.now() - start) i++
      seek(i)
      if (i === replay!.length - 1) play(false)
      else id = requestAnimationFrame(next)
    }
    if (i === replay.length - 1) {
      seek(0)
      play(false)
      return
    }
    next()
    return () => cancelAnimationFrame(id)
  }, [playing, replay])
  function exitReplay() {
    setReplay(undefined)
    play(false)
  }
  // slice 复制数组容器。每个样本来自独立的 JSON 解析，后续只读，所以不必再深拷贝每个字段。
  function openReplay() {
    const list = station.buffer.current.slice()
    if (list.length < 2) return station.toast('正在积累数据，请稍后回放')
    setExpand(false)
    setReplay(list)
    seek(0)
    play(true)
  }
  // 模型旁的状态、关节读数、坐标应取同一个时间点。退出回放时自动退回最新实时帧。
  const s = historic ?? station.frame!
  return (
    <main className="work" hidden={!active}>
      <div className="left">
        <section
          className={'viewport card' + (expand ? ' expanded' : '')}
          onPointerDown={(e) => {
            if (!(e.target as HTMLElement).closest('.toolbar')) setMenu('')
          }}
        >
          <div ref={root} className="canvas" />
          {fail && <div className="no-gl">浏览器未能初始化 WebGL 2，请检查硬件加速后刷新。</div>}
          <div className="v-head">
            <div className="v-title">
              <h1>搬运工作站 01</h1>
              <Status s={s} offline={!station.online} replay={!!replay} />
            </div>
            <span className="caption">
              AR-6 <em /> 六轴工业机械臂
            </span>
          </div>
          <div className="toolbar">
            <button
              aria-label="相机视角"
              className="view-btn"
              onClick={() => setMenu(menu === 'view' ? '' : 'view')}
            >
              <Scan size={17} />
              <span>{view}</span>
              <ChevronDown size={14} />
            </button>
            <div className="tools">
              <button
                title="重置视角"
                onClick={() => {
                  viewer.current?.reframe('默认视角')
                  setView('默认视角')
                  setMenu('')
                }}
              >
                <Expand />
              </button>
              <button
                title="图层设置"
                className={menu === 'layers' ? 'active' : ''}
                onClick={() => setMenu(menu === 'layers' ? '' : 'layers')}
              >
                <LayersIcon />
              </button>
              <button
                title="保存场景截图"
                onClick={() => {
                  viewer.current?.capture()
                  setMenu('')
                }}
              >
                <Camera />
              </button>
              <button
                title={expand ? '退出全屏' : '全屏查看'}
                onClick={() => {
                  setExpand(!expand)
                  setMenu('')
                }}
              >
                {expand ? <Minimize /> : <Maximize />}
              </button>
            </div>
            {menu === 'view' && (
              <div className="popover views">
                {Object.keys(angles).map((v) => (
                  <button
                    key={v}
                    onClick={() => {
                      setView(v)
                      viewer.current?.reframe(v as keyof typeof angles)
                      setMenu('')
                    }}
                  >
                    {v}
                    {view === v && <Check size={15} />}
                  </button>
                ))}
              </div>
            )}
            {menu === 'layers' && (
              <div className="popover">
                {(['path', 'grid', 'marks'] as const).map((k, i) => (
                  <label key={k}>
                    {['搬运路径', '地面网格', '工位标线'][i]}
                    <input
                      type="checkbox"
                      checked={layers[k]}
                      onChange={() => setLayers({ ...layers, [k]: !layers[k] })}
                    />
                  </label>
                ))}
                <button disabled={exporting || fail} onClick={downloadModel}>
                  <Download size={14} />
                  {exporting ? '正在导出' : '导出模型 GLB'}
                </button>
              </div>
            )}
          </div>
          <svg viewBox="0 0 64 64" className="axes">
            {['#ef5351', '#14a47c', '#3670ee'].map((color, i) => (
              <g key={color}>
                <line x1="32" y1="32" stroke={color} strokeWidth="2.4" strokeLinecap="round" />
                <text fill={color} fontSize="10" fontWeight="700" textAnchor="middle">
                  {'XYZ'[i]}
                </text>
              </g>
            ))}
            <circle cx="32" cy="32" r="3.5" fill="#435066" />
          </svg>
          {expand && (
            <button
              className="stop overlay-stop"
              disabled={!station.online}
              onClick={() => {
                setExpand(false)
                station.send({ type: 'fault', value: 'estop' })
              }}
            >
              紧急停止
            </button>
          )}
          {replay && historic ? (
            <div className="timeline">
              <button
                className="bare"
                title={playing ? '暂停回放' : '播放回放'}
                onClick={() => {
                  if (!playing && index === replay.length - 1) seek(0)
                  play(!playing)
                }}
              >
                {playing ? <Pause size={18} /> : <Play size={18} />}
              </button>
              <span>{formatTime(historic.time)}</span>
              <input
                aria-label="回放进度"
                type="range"
                min={0}
                max={replay.length - 1}
                value={index}
                onChange={(e) => {
                  play(false)
                  seek(+e.target.value)
                }}
              />
              <span>{formatTime(replay[replay.length - 1].time)}</span>
              <button className="bare" title="关闭回放" onClick={exitReplay}>
                <X size={17} />
              </button>
            </div>
          ) : (
            <>
              <div className="mouse">
                <Mouse size={13} />
                左键旋转 <i /> 右键平移 <i /> 滚轮缩放
              </div>
              <button className="history" disabled={!!station.frame?.fault} onClick={openReplay}>
                <History size={16} />
                轨迹回放
              </button>
            </>
          )}
        </section>
        <Metrics s={s} samples={replay ? replay.slice(0, index + 1) : station.buffer.current} />
      </div>
      <Control s={s} replay={!!historic} exitReplay={exitReplay} station={station} onTasks={onTasks} />
    </main>
  )
}
