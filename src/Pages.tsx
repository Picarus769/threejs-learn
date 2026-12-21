// 三个业务页面共用一个 station。任务页发送命令，数据页分析近期帧，日志页查看低频事件。
import { useState } from 'react'
import {
  Plus,
  Play,
  Pause,
  Trash2,
  Download,
  ListOrdered,
  History,
  TriangleAlert,
  Activity,
  Thermometer,
  ClipboardList,
  CircleStop,
  FileText,
  ShieldAlert,
  Search,
} from 'lucide-react'
import { joints, phases, cycleSeconds } from '../shared/arm'
import { faults, type Frame, type Job } from '../shared/protocol'
import { csv, formatDate, formatTime, type Station } from './useStation'
import { Status } from './Control'
import { Plot, colors } from './plots'

// 同一张表渲染排队任务和历史记录。有 remove 回调时显示移除操作，否则显示结束结果。
function JobsTable({ list, remove }: { list: Job[]; remove?: (j: Job) => void }) {
  return list.length ? (
    <div className="table-scroll">
      <table>
        <thead>
          <tr>
            <th>编号</th>
            <th>任务名称</th>
            <th>完成 / 目标</th>
            <th>{remove ? '创建' : '结束'}时间</th>
            <th>{remove ? '操作' : '结果'}</th>
          </tr>
        </thead>
        <tbody>
          {list.map((j) => (
            <tr key={j.id}>
              <td>#{String(j.id).padStart(4, '0')}</td>
              <td>{j.name}</td>
              <td>
                {j.count} / {j.target}
              </td>
              <td>{formatDate(j.ended ?? j.created)}</td>
              <td>
                {remove ? (
                  <button title="移除任务" className="bare" onClick={() => remove(j)}>
                    <Trash2 size={16} />
                  </button>
                ) : (
                  j.result
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  ) : (
    <div className="empty">{remove ? '队列为空，添加任务后将在此显示' : '暂无已结束的任务'}</div>
  )
}
// 表单临时状态留在组件中。服务器确认后通过 records 和 frame 更新任务，避免本地先插入导致重复。
export function Tasks({ st }: { st: Station }) {
  const { records, send, online } = st
  const s = st.frame!,
    job = s.job
  const [name, setName] = useState(''),
    [count, setCount] = useState(12)
  // 当前任务的启停需要自动模式。离线或故障期间也不能发送有效的运动指令。
  const disabled = s.mode !== 'auto' || !!s.fault || !online
  return (
    <main className="page">
      <div className="page-head">
        <div>
          <h1>任务管理</h1>
          <p>按创建顺序执行搬运任务，每 4 件自动更换托盘。</p>
        </div>
      </div>
      <div className="split">
        <section className="card pane job">
          <div className="row">
            <h2>
              <ClipboardList />
              当前任务
            </h2>
            <Status s={s} offline={!online} />
          </div>
          {job ? (
            <>
              <div className="row job-name">
                <b>
                  #{String(job.id).padStart(4, '0')}　{job.name}
                </b>
                <span>
                  {job.count} / {job.target} 件
                </span>
              </div>
              <div className="progress">
                <div style={{ width: (100 * job.count) / job.target + '%' }} />
              </div>
              <div className="row helper">
                <span>{s.mode === 'auto' ? phases[s.phase][0] : '自动任务挂起'}</span>
                <span>标称节拍 {((cycleSeconds * 100) / s.rate).toFixed(1)} s / 件</span>
              </div>
              <div className="actions">
                <button
                  className="primary"
                  disabled={disabled}
                  onClick={() => send({ type: s.running ? 'pause' : 'run' })}
                >
                  {s.running ? <Pause size={16} /> : <Play size={16} />}
                  {s.running ? '暂停任务' : '启动任务'}
                </button>
                <button
                  disabled={disabled}
                  onClick={() => {
                    if (confirm('终止当前任务并清空工位？排队的下一项任务将保持暂停。'))
                      send({ type: 'skip' })
                  }}
                >
                  <CircleStop size={16} />
                  终止任务
                </button>
              </div>
            </>
          ) : (
            <div className="empty">工站空闲，创建任务后点击启动。</div>
          )}
          {disabled && <p className="helper">请在工站在线、无故障且处于自动模式时操作。</p>}
        </section>
        <form
          className="card pane new-job"
          onSubmit={(e) => {
            e.preventDefault()
            send({ type: 'create', name, target: count }, () => {
              setName('')
              st.toast('任务已添加')
            })
          }}
        >
          <h2>
            <Plus />
            新建搬运任务
          </h2>
          <label>
            任务名称
            <input
              required
              value={name}
              maxLength={24}
              placeholder="例如，A 线电池模组入库"
              onChange={(e) => setName(e.target.value)}
            />
          </label>
          <label>
            目标数量（件）
            <input
              type="number"
              required
              min={1}
              max={9999}
              value={count || ''}
              onChange={(e) => setCount(+e.target.value)}
            />
          </label>
          <button className="primary" disabled={!online || !!s.fault}>
            <Plus size={16} />
            {job || s.mode === 'manual' ? '加入队列' : '创建并载入'}
          </button>
        </form>
      </div>
      <section className="card pane">
        <h2>
          <ListOrdered />
          等待队列 <em>{records.queue.length}</em>
        </h2>
        <JobsTable
          list={records.queue}
          remove={(j) => {
            if (confirm('从队列移除「' + j.name + '」？')) send({ type: 'removeJob', value: j.id })
          }}
        />
      </section>
      <section className="card pane">
        <h2>
          <History />
          历史任务 <em>{records.history.length}</em>
        </h2>
        <JobsTable list={records.history} />
      </section>
    </main>
  )
}
// 把取数规则 field 作为参数传进来。速度、功率和角度共用同一套坐标变换与交互代码。
function Series({
  list,
  cursor,
  hover,
  inspect,
  label,
  unit,
  color,
  field,
}: {
  list: Frame[]
  cursor: number | null
  hover: (value: number | null) => void
  inspect: (index: number) => void
  label: string
  unit: string
  color: string
  field: (f: Frame) => number
}) {
  const data = list.map(field)
  // 放大十倍取整再除以十，得到向外扩展到一位小数的边界。预留 0.1 避免全零数据除以零。
  const max = Math.ceil(Math.max(...data, 0.1) * 10) / 10
  const min = Math.floor(Math.min(...data, 0) * 10) / 10
  // clientX 与矩形 left 都相对浏览器视口。先换算成 SVG 的 480 单位宽度，再扣掉左右留白。
  // 绘图有效区从 3 到 475，宽 472。改 plots.tsx 的留白时也要同步这里。
  const position = (e: React.MouseEvent) => {
    const rect = e.currentTarget.getBoundingClientRect()
    return Math.max(0, Math.min(1, (((e.clientX - rect.left) / rect.width) * 480 - 3) / 472))
  }
  // 比例 1 应对应最后一个元素，下标为长度减一。没有悬停时默认展示最新值。
  const idx = Math.round((cursor ?? 1) * (list.length - 1))
  const sample = list[idx]
  const x = ((3 + (cursor ?? 1) * 472) / 480) * 100
  // SVG 从左上角向下计数，所以数值越大，屏幕 y 越小。148 是底线，143 是有效绘图高度。
  const y = ((148 - ((data[idx] - min) / (max - min)) * 143) / 152) * 100
  return (
    <section className="card pane chart">
      <div className="row">
        <h2>{label}</h2>
        <b style={{ color }}>
          {data[idx]?.toFixed(2)} {unit}
        </b>
      </div>
      <div className="chart-body">
        <div className="scale">
          <span>{max}</span>
          <span>{((max + min) / 2).toFixed(1)}</span>
          <span>{min}</span>
        </div>
        <button
          className="bare probe"
          aria-label={label + '曲线回放'}
          onPointerMove={(e) => hover(position(e))}
          onPointerLeave={() => hover(null)}
          onClick={(e) => inspect(e.detail === 0 ? idx : Math.round(position(e) * (list.length - 1)))}
        >
          <Plot data={data} color={color} range={[min, max]} />
          {cursor !== null && sample && (
            <span className="cross" style={{ left: x + '%' }}>
              <i style={{ top: y + '%', background: color }} />
              <time style={{ transform: 'translateX(' + (x > 82 ? '-100%' : x < 18 ? '0%' : '-50%') + ')' }}>
                {formatTime(sample.time)}.{String(sample.time % 1000).padStart(3, '0')}
              </time>
            </span>
          )}
        </button>
      </div>
      {list.length > 0 && (
        <div className="row time-scale">
          <span>{formatTime(list[0].time)}</span>
          <span>{formatTime(list[list.length - 1].time)}</span>
        </div>
      )}
    </section>
  )
}
export function Analytics({ st }: { st: Station }) {
  const s = st.frame!
  const [joint, choose] = useState(0)
  // 把悬停比例放在三个图表的共同父组件里，一张图更新时其他图也能读到同一个采样时刻。
  const [cursor, hover] = useState<number | null>(null)
  // 本次渲染持有固定的样本顺序。点击时用同一份数组定位，避免滚动窗口引起下标偏移。
  const list = st.buffer.current.slice()
  // 先交给 station 保存本次快照，再切换地址。Twin 激活后会消费它并停在选中的姿态。
  function inspect(index: number) {
    if (s.fault) return st.toast('请先复位故障，再查看历史姿态')
    if (list.length < 2) return st.toast('数据正在积累，请稍后重试')
    st.inspection.current = { frames: list, index }
    location.hash = 'twin'
  }
  const shared = { list, cursor, hover, inspect }
  return (
    <main className="page">
      <div className="page-head">
        <div>
          <h1>数据监测</h1>
          <p>最近 60 秒 · {list.length} 个采样点 · 点击曲线查看对应的 3D 姿态</p>
        </div>
        <button
          onClick={() =>
            csv('AXIS-Telemetry', [
              [
                '时间戳(ms)',
                '帧号',
                '倍率(%)',
                '运动模式',
                '运行',
                '故障',
                '任务ID',
                '动作阶段',
                '夹持量',
                '累计件数',
                'X(m)',
                'Y(m)',
                'Z(m)',
                '速度(m/s)',
                '功率(kW)',
                ...joints.map((j) => j + '(°)'),
                ...joints.map((j) => j + '(℃)'),
              ],
              ...list.map((f) => [
                f.time,
                f.seq,
                f.rate,
                f.mode,
                +f.running,
                f.fault ?? '',
                f.job?.id ?? '',
                phases[f.phase][0],
                f.grip,
                f.total,
                ...f.tcp,
                f.velocity,
                f.power,
                ...f.q,
                ...f.temperature,
              ]),
            ])
          }
        >
          <Download size={16} />
          导出 CSV
        </button>
      </div>
      <div className="charts">
        <Series {...shared} label="末端速度" field={(f) => f.velocity} unit="m/s" color={colors[0]} />
        <Series {...shared} label="实时功率" field={(f) => f.power} unit="kW" color={colors[1]} />
        <Series
          {...shared}
          label={'J' + (joint + 1) + ' · ' + joints[joint]}
          field={(f) => f.q[joint]}
          unit="°"
          color={colors[3]}
        />
        <section className="card pane temps">
          <div className="row">
            <h2>
              <Thermometer />
              关节温度
            </h2>
            <span className="subtle">点击关节查看角度曲线</span>
          </div>
          {s.temperature.map((v, i) => (
            <button key={i} className={'bare ' + (i === joint ? 'active' : '')} onClick={() => choose(i)}>
              <b>J{i + 1}</b>
              {joints[i]}
              <div className="progress">
                <div style={{ width: v + '%', background: v > 60 ? '#ee553e' : '#18b397' }} />
              </div>
              <strong>{v.toFixed(1)} ℃</strong>
            </button>
          ))}
        </section>
      </div>
      <section className="card pane">
        <h2>
          <Activity />
          计算说明
        </h2>
        <p>
          速度取相邻仿真步的末端位移除以步长。功率与关节转速正相关，温度以一阶滞后跟随负载变化。三者均来自教学仿真模型。
        </p>
      </section>
    </main>
  )
}
export function Events({ st }: { st: Station }) {
  const { records, send } = st
  const [type, filter] = useState('all'),
    [query, search] = useState('')
  const levels = { info: '信息', warn: '警告', error: '故障' }
  // 筛选条件同时成立才保留事件。界面表格与导出使用同一份结果。
  const rows = records.logs.filter(
    (e) => (e.level === type || type === 'all') && e.body.includes(query.trim()),
  )
  const fault = st.frame?.fault
  return (
    <main className="page">
      <div className="page-head">
        <div>
          <h1>事件日志</h1>
          <p>记录操作指令、任务进度与异常信息，最近 300 条保存在本地服务。</p>
        </div>
        <button
          onClick={() =>
            csv('AXIS-Events', [
              ['时间', '级别', '内容'],
              ...rows.map((r) => [formatDate(r.time), levels[r.level], r.body]),
            ])
          }
        >
          <Download size={16} />
          导出 CSV
        </button>
      </div>
      <section className="card pane injections">
        <div>
          <h2>
            <ShieldAlert />
            {fault ? faults[fault] : '故障模拟'}
          </h2>
          <p>
            {fault
              ? '复位后仍会保持停止状态，请回到数字孪生页检查。'
              : '注入异常后，仿真器立即停止并锁定运动指令。'}
          </p>
        </div>
        <div className="actions">
          {fault ? (
            <button disabled={!st.online} onClick={() => send({ type: 'reset' })}>
              故障复位
            </button>
          ) : (
            <>
              <button disabled={!st.online} onClick={() => send({ type: 'fault', value: 'sensor' })}>
                <TriangleAlert size={16} />
                光电传感器异常
              </button>
              <button disabled={!st.online} onClick={() => send({ type: 'fault', value: 'motor' })}>
                <TriangleAlert size={16} />
                驱动器过载
              </button>
            </>
          )}
        </div>
      </section>
      <section className="card pane">
        <div className="filters">
          <h2>
            <FileText />
            日志列表 <em>{rows.length}</em>
          </h2>
          <label>
            <Search size={15} />
            <input placeholder="搜索日志" value={query} onChange={(e) => search(e.target.value)} />
          </label>
          <select aria-label="日志级别" value={type} onChange={(e) => filter(e.target.value)}>
            <option value="all">全部级别</option>
            {Object.entries(levels).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </select>
        </div>
        <div className="table-scroll">
          <table>
            <thead>
              <tr>
                <th>时间</th>
                <th>级别</th>
                <th>事件内容</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r, i) => (
                <tr key={i}>
                  <td>{formatDate(r.time)}</td>
                  <td>
                    <span className={'status ' + { info: 'blue', warn: 'amber', error: 'red' }[r.level]}>
                      {levels[r.level]}
                    </span>
                  </td>
                  <td>{r.body}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {!rows.length && <div className="empty">没有符合条件的日志</div>}
      </section>
    </main>
  )
}
