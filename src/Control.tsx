// 右侧操作面板。观察 s 与 station 的区别。s 可能是历史帧，station.frame 始终代表最近的实时状态。
import { useState } from 'react'
import {
  SlidersHorizontal,
  OctagonPause,
  Pause,
  Play,
  StepForward,
  RotateCcw,
  Axis3D,
  Minus,
  Plus,
  Bookmark,
  Trash2,
  MapPinned,
  Check,
  Settings2,
} from 'lucide-react'
import { joints, limits, phases } from '../shared/arm'
import { faults, type Frame } from '../shared/protocol'
import type { Station } from './useStation'

// 把多个状态组合成一个徽标。条件按优先级排列，例如断线时不要继续显示旧帧里的运行中。
export function Status({
  s,
  offline = false,
  replay = false,
}: {
  s: Frame
  offline?: boolean
  replay?: boolean
}) {
  const [name, style] = offline
    ? ['已离线', 'red']
    : replay
      ? ['历史回放', 'blue']
      : s.fault
        ? ['故障', 'red']
        : s.moving
          ? ['运动中', 'green']
          : s.mode === 'manual'
            ? ['手动示教', 'blue']
            : !s.job
              ? ['空闲', 'gray']
              : s.stepping
                ? ['单步执行', 'blue']
                : s.running
                  ? ['运行中', 'green']
                  : ['已暂停', 'amber']
  return (
    <span className={'status ' + style}>
      <i />
      {name}
    </span>
  )
}
// 滑动过程中先改变草稿，松手或键盘操作结束时提交。这样拖过几十个刻度也不会连续发几十条命令。
function Rate({ s, station }: { s: Frame; station: Station }) {
  const [draft, setDraft] = useState<number>()
  // 空值合并符 ?? 只在左侧为 null 或 undefined 时使用右侧。没有草稿时展示服务器倍率。
  const value = draft ?? s.rate
  // 清掉草稿后回到服务端读数。相同的倍率不用重复提交，避免产生无意义日志。
  function commit(n: number) {
    setDraft(undefined)
    if (n !== s.rate) station.send({ type: 'rate', value: n })
  }
  return (
    <label className="rate">
      <span>速度倍率</span>
      <input
        type="range"
        min={10}
        max={150}
        step={5}
        value={value}
        style={{ '--fill': (value - 10) / 1.4 + '%' } as React.CSSProperties}
        onChange={(e) => setDraft(+e.target.value)}
        onPointerUp={(e) => commit(+e.currentTarget.value)}
        onKeyUp={(e) => commit(+e.currentTarget.value)}
        onBlur={(e) => {
          if (draft !== undefined) commit(+e.target.value)
        }}
      />
      <b>{value}%</b>
    </label>
  )
}
// 名称和所选下标只属于这个表单。示教点列表由服务器保存，因此另一个标签页也能调用。
function Teach({ s, station }: { s: Frame; station: Station }) {
  const { send, records } = station
  const [name, setName] = useState('')
  const [index, setIndex] = useState(0)
  // 删除点位后旧索引可能不再有效，按钮需要检查 pose 是否存在。
  const pose = records.poses[index]
  return (
    <>
      <div className="button-row">
        {s.moving ? (
          <button className="primary" onClick={() => send({ type: 'pause' })}>
            <Pause size={15} />
            停止运动
          </button>
        ) : (
          <button onClick={() => send({ type: 'home' })}>
            <MapPinned size={16} />
            示教原点
          </button>
        )}
        <button disabled={s.moving} onClick={() => send({ type: 'grip', value: s.grip > 0.5 ? 0 : 1 })}>
          <Settings2 size={16} />
          {s.grip > 0.5 ? '张开' : '闭合'}夹爪
        </button>
      </div>
      <div className="pose-row">
        <input
          placeholder="输入示教点名称"
          maxLength={16}
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
        <button
          disabled={!name.trim() || s.moving}
          onClick={() =>
            send({ type: 'save', name }, () => {
              setName('')
              setIndex(records.poses.length)
              station.toast('已保存示教点')
            })
          }
        >
          <Bookmark size={15} />
          保存
        </button>
      </div>
      <div className="pose-row">
        <select value={index} onChange={(e) => setIndex(+e.target.value)} aria-label="选择示教点">
          {!records.poses.length && <option>暂无示教点</option>}
          {records.poses.map((p, i) => (
            <option key={i} value={i}>
              {p.name}
            </option>
          ))}
        </select>
        <button disabled={!pose || s.moving} onClick={() => send({ type: 'recall', value: index })}>
          <Play size={14} />
          调用
        </button>
        <button
          title="删除示教点"
          className="square"
          disabled={!pose || s.moving}
          onClick={() => {
            if (confirm('确定删除该示教点？')) send({ type: 'removePose', value: index }, () => setIndex(0))
          }}
        >
          <Trash2 size={15} />
        </button>
      </div>
    </>
  )
}
// 自动模式展示六根角度条。手动模式用同一块区域展示点动按钮，cart 决定操作关节还是坐标。
function Monitor({
  s,
  station,
  lock,
  manual,
}: {
  s: Frame
  station: Station
  lock: boolean
  manual: boolean
}) {
  const [cart, setCart] = useState(false)
  const [step, setStep] = useState(1)
  // sign 取 +1 或 -1。关节步长用度，坐标步长的每一档是 5 mm，乘 0.005 转成协议需要的米。
  const move = (axis: number, sign: number) =>
    station.send({ type: cart ? 'cartesian' : 'joint', axis, delta: step * sign * (cart ? 0.005 : 1) })
  return (
    <section className="card monitor">
      <div className="card-title">
        <h2>
          <Axis3D />
          {manual ? '手动点动' : '关节状态'}
        </h2>
        {manual ? (
          <select aria-label="点动步长" value={step} onChange={(e) => setStep(+e.target.value)}>
            {[1, 5, 10].map((v) => (
              <option key={v} value={v}>
                步长 {cart ? v * 5 + ' mm' : v + '°'}
              </option>
            ))}
          </select>
        ) : (
          <span className="subtle">角度 (°)</span>
        )}
      </div>
      {manual && (
        <div className="switch compact">
          <button className={!cart ? 'selected' : ''} onClick={() => setCart(false)}>
            关节点动
          </button>
          <button className={cart ? 'selected' : ''} onClick={() => setCart(true)}>
            坐标点动
          </button>
        </div>
      )}
      <div className="joint-list">
        {(cart && manual ? ['左右', '上下', '前后'] : joints).map((name, i) => {
          // 把区间 [a,b] 映射到 [0,100]。零度位置也要单独计算，因为各关节左右限位并不对称。
          const [a, b] = limits[i],
            pos = ((s.q[i] - a) / (b - a)) * 100,
            zero = (-a / (b - a)) * 100
          return (
            <div className="joint" key={name}>
              <b className="joint-id">{cart && manual ? 'XYZ'[i] : 'J' + (i + 1)}</b>
              <span>{name}</span>
              {manual ? (
                <div className="jog">
                  <button title={name + '减小'} disabled={lock || s.moving} onClick={() => move(i, -1)}>
                    <Minus size={15} />
                  </button>
                  <button title={name + '增大'} disabled={lock || s.moving} onClick={() => move(i, 1)}>
                    <Plus size={15} />
                  </button>
                </div>
              ) : (
                <div className="track" title={a + '° ～ ' + b + '°'}>
                  <i style={{ left: zero + '%' }} />
                  <div style={{ left: Math.min(pos, zero) + '%', width: Math.abs(pos - zero) + '%' }} />
                  <b style={{ left: pos + '%' }} />
                </div>
              )}
              <strong>
                {cart && manual ? (s.tcp[i] * 1000).toFixed(0) + ' mm' : s.q[i].toFixed(1) + '°'}
              </strong>
            </div>
          )
        })}
        {cart && manual && <p className="helper">坐标点动保持夹爪竖直。关节姿态改变后，请先回到示教原点。</p>}
      </div>
      <div className="tcp">
        <div className="row">
          <b>
            末端坐标 <span>TCP</span>
          </b>
          <span className="subtle">mm</span>
        </div>
        <div className="coords">
          {s.tcp.map((v, i) => (
            <div key={i}>
              <b>{'XYZ'[i]}</b>
              {(v * 1000).toFixed(1)}
            </div>
          ))}
        </div>
      </div>
    </section>
  )
}
export function Control({
  s,
  station,
  replay,
  onTasks,
  exitReplay,
}: {
  s: Frame
  station: Station
  replay: boolean
  onTasks: () => void
  exitReplay: () => void
}) {
  const { send, online } = station
  const manual = s.mode === 'manual' && !replay
  // 防止在回放时把历史姿态当成当前设备操作。紧急停止保留独立入口，直接作用于实时工站。
  const lock = !online || !!station.frame?.fault || replay
  const job = s.job
  return (
    <aside className="side">
      <section className="card control">
        <div className="card-title">
          <h2>
            <SlidersHorizontal />
            运行控制
          </h2>
          <button
            className="stop"
            disabled={!online || station.frame?.fault === 'estop'}
            onClick={() => {
              exitReplay()
              send({ type: 'fault', value: 'estop' })
            }}
          >
            <OctagonPause size={16} />
            紧急停止
          </button>
        </div>
        {station.frame?.fault && !replay ? (
          <div className="fault">
            <strong>{faults[station.frame.fault]}</strong>
            <p>工站运动已锁定。复位后需手动恢复运行。</p>
            <button disabled={!online} onClick={() => send({ type: 'reset' })}>
              <RotateCcw size={15} />
              故障复位
            </button>
          </div>
        ) : replay ? (
          <div className="replay-note">
            <strong>正在查看历史数据</strong>
            <p>回放期间，仿真器仍按原状态运行。紧急停止始终作用于实时工站。</p>
            <button className="primary" onClick={exitReplay}>
              返回实时
            </button>
          </div>
        ) : (
          <fieldset disabled={lock}>
            <div className="switch">
              <button
                className={!manual ? 'selected' : ''}
                disabled={s.moving}
                onClick={() => send({ type: 'mode', value: 'auto' })}
              >
                自动模式
              </button>
              <button
                className={manual ? 'selected' : ''}
                onClick={() => send({ type: 'mode', value: 'manual' })}
              >
                手动示教
              </button>
            </div>
            {manual ? (
              <Teach s={s} station={station} />
            ) : (
              <>
                {job ? (
                  <div className="progress-block">
                    <div className="row">
                      <button className="bare job-link" onClick={onTasks}>
                        {job.name}
                      </button>
                      <span className="fraction">
                        <b>{job.count}</b> / {job.target}
                      </span>
                    </div>
                    <div className="progress">
                      <div
                        style={{
                          width:
                            ((job.count + (s.phase + s.fraction) / phases.length) / job.target) * 100 + '%',
                        }}
                      />
                    </div>
                    <div className="row phase">
                      <span>{phases[s.phase][0]}</span>
                      <span>{s.phase + 1} / 8 步</span>
                    </div>
                  </div>
                ) : (
                  <button onClick={onTasks}>
                    <Check size={15} />
                    当前无任务，前往创建
                  </button>
                )}
                <Rate s={s} station={station} />
                <div className="button-row auto">
                  <button
                    disabled={!job}
                    className="primary"
                    onClick={() => send({ type: s.running ? 'pause' : 'run' })}
                  >
                    {s.running ? (
                      <Pause fill="currentColor" size={16} />
                    ) : (
                      <Play fill="currentColor" size={16} />
                    )}
                    {s.running ? '暂停运行' : '启动运行'}
                  </button>
                  <button
                    disabled={!job || s.running}
                    title="暂停后执行一个动作段"
                    onClick={() => send({ type: 'step' })}
                  >
                    <StepForward size={17} />
                    单步
                  </button>
                </div>
              </>
            )}
          </fieldset>
        )}
      </section>
      <Monitor s={s} station={station} manual={manual} lock={lock} />
    </aside>
  )
}
