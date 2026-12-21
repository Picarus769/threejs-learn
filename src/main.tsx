// 前端入口。先读 App 的数据来源和页面切换，再进 Twin 看场景。
// React 负责描述界面，机械臂的位置由服务器发来的数据决定。
import { useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import {
  Box,
  ClipboardList,
  ChartNoAxesCombined,
  ScrollText,
  BookOpen,
  Signal,
  WifiOff,
  X,
  ChevronRight,
  OctagonPause,
} from 'lucide-react'
import { Twin } from './Twin'
import { Tasks, Analytics, Events } from './Pages'
import { useStation } from './useStation'
import './style.css'

// 三个数组用同一个下标关联标签、图标与地址。增加页面时要保持顺序一致。
const tabs = ['数字孪生', '任务管理', '数据监测', '事件日志']
const icons = [Box, ClipboardList, ChartNoAxesCombined, ScrollText]
const hashes = ['twin', 'tasks', 'analytics', 'events']
// location.hash 包含开头的 #。去掉它后查找页面编号，找不到时 indexOf 返回 -1，回退到首页。
const getTab = () => Math.max(0, hashes.indexOf(location.hash.slice(1)))
// 父组件把关闭操作作为函数传进来。内部面板阻止点击冒泡，避免点击说明文字时误关弹窗。
function Guide({ close }: { close: () => void }) {
  return (
    <div className="modal" onClick={close}>
      <article
        role="dialog"
        aria-modal="true"
        aria-label="操作指南"
        className="card pane"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="row">
          <h2>
            <BookOpen />
            操作指南
          </h2>
          <button className="bare" onClick={close}>
            <X size={19} />
          </button>
        </div>
        <p>
          这里是一座本地六轴机械臂仿真工站，所有浏览器标签页共享同一台虚拟设备。第一次启动会自动执行内置任务。
        </p>
        {[
          ['观察搬运', '拖动左键旋转，右键平移，滚轮缩放。图层菜单可开关路径。双指可以在触屏设备上缩放。'],
          [
            '运行和单步',
            '调节倍率，暂停后点「单步」执行至当前动作段末尾。任务管理里可以创建、排队和终止任务。',
          ],
          [
            '手动示教',
            '切换后自动任务挂起，工件暂存到取料位。需要时会自动回撤。试着点动 J1、保存点位、回到原点，再调用点位。返回自动模式后点击启动。',
          ],
          [
            '复盘一次故障',
            '在事件日志注入故障，观察数据监测的变化。复位后回到工站，使用「轨迹回放」拖动时间轴，再返回实时画面。',
          ],
        ].map(([title, body], i) => (
          <div key={title} className="guide-line">
            <em>{i + 1}</em>
            <div>
              <b>{title}</b>
              <p>{body}</p>
            </div>
          </div>
        ))}
        <p>
          所有数值均为模拟数据。演示系统仅用于学习，不可用于控制真实机械臂。源码导读和练习见项目 README.md。
        </p>
        <button className="primary" onClick={close}>
          开始操作
          <ChevronRight size={16} />
        </button>
      </article>
    </div>
  )
}
function App() {
  // 只在共同父组件建立一次连接。页面共享 station，即使切换到日志页，遥测缓冲区仍会更新。
  const station = useStation()
  // 传入函数本身让 React 在初始化时读取地址。浏览器前进、后退由下面的 hashchange 处理。
  const [tab, setTab] = useState(getTab)
  const [guide, showGuide] = useState(false)
  const { online, frame, latency } = station
  useEffect(() => {
    // 修改 # 后面的内容不会整页刷新。同步标签下标并滚回顶部，避免保留上页的滚动位置。
    const change = () => {
      setTab(getTab())
      window.scrollTo(0, 0)
    }
    const esc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') showGuide(false)
    }
    window.addEventListener('hashchange', change)
    window.addEventListener('keydown', esc)
    return () => {
      // 组件卸载时用注册时的同一个函数引用解绑，避免下次挂载后重复触发。
      window.removeEventListener('hashchange', change)
      window.removeEventListener('keydown', esc)
    }
  }, [])
  return (
    <>
      <header>
        <div className="brand">
          <img src="/axis.svg" alt="" />
          AXIS<span>机器人云控平台</span>
        </div>
        <nav>
          {tabs.map((t, i) => {
            const Icon = icons[i]
            return (
              <a key={t} href={'#' + hashes[i]} className={i === tab ? 'current' : ''}>
                <Icon size={18} />
                {t}
                {i === 3 && frame?.fault && <i />}
              </a>
            )
          })}
        </nav>
        <div className="connection">
          {tab !== 0 && (
            <button
              title="紧急停止"
              className="stop"
              disabled={!online}
              onClick={() => station.send({ type: 'fault', value: 'estop' })}
            >
              <OctagonPause size={16} />
            </button>
          )}
          <span className={online ? 'connected' : 'offline'}>
            <i />
            {online ? '仿真在线' : '重连中'}
          </span>
          <span className="latency">
            {online ? <Signal size={15} /> : <WifiOff size={15} />}
            {online ? latency + ' ms' : '--'}
          </span>
          <button className="bare" title="操作指南" onClick={() => showGuide(true)}>
            <BookOpen size={18} />
            <span>操作指南</span>
          </button>
        </div>
      </header>
      {frame ? (
        <>
          <Twin station={station} active={tab === 0} onTasks={() => (location.hash = 'tasks')} />
          {tab === 1 && <Tasks st={station} />}
          {tab === 2 && <Analytics st={station} />}
          {tab === 3 && <Events st={station} />}
        </>
      ) : (
        <div className="loading">
          <img src="/axis.svg" width="48" alt="AXIS" />
          正在连接本地仿真工站…
        </div>
      )}
      {frame && !online && <div className="banner">仿真连接中断，当前显示最后一帧。正在重连…</div>}
      {frame?.fault && tab !== 0 && tab !== 3 && (
        <a className="banner" href="#events">
          工站已锁定，前往事件日志复位
        </a>
      )}
      {station.notice && (
        <div role="status" className="notice">
          {station.notice}
        </div>
      )}
      {guide && <Guide close={() => showGuide(false)} />}
    </>
  )
}
// index.html 提供根节点。末尾的 ! 告诉类型系统这里一定存在元素，运行时不会自动创建它。
createRoot(document.getElementById('root')!).render(<App />)
