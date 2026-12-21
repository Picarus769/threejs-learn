// 场景生命周期。初始化创建一次模型和相机，render 按需更新，dispose 释放资源。
// 读代码时注意区分镜头在移动和设备在移动，两者属于不同坐标变换。
import * as T from 'three'
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js'
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js'
import { blend, clamp, mix, type Vec } from '../../shared/arm'
import type { Frame } from '../../shared/protocol'
import { makeCell } from './cell'
import { makeRobot } from './robot'

export type View = '默认视角' | '正视图' | '俯视图' | '侧视图'
export type Layers = { path: boolean; grid: boolean; marks: boolean }
export const angles: Record<View, Vec> = {
  默认视角: [-0.52, 0.55, 1],
  正视图: [0, 0.1, 1],
  俯视图: [0.001, 1, 0.001],
  侧视图: [1, 0.32, 0.03],
}
export function createViewer(el: HTMLDivElement, read: () => Frame | undefined, layers: () => Layers) {
  // WebGLRenderer 把三维物体投影到二维画布。抗锯齿用于减轻斜边的阶梯感。
  const renderer = new T.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' })
  const gl = renderer.getContext()
  const info = gl.getExtension('WEBGL_debug_renderer_info')
  // 软件渲染通常由 CPU 承担绘制。检测到这种环境时降低阴影分辨率和像素比。
  const software =
    !!info && /swiftshader|llvmpipe|software/i.test(gl.getParameter(info.UNMASKED_RENDERER_WEBGL))
  renderer.toneMapping = T.NeutralToneMapping
  renderer.toneMappingExposure = 1.05
  renderer.shadowMap.enabled = true
  renderer.shadowMap.type = T.PCFSoftShadowMap
  const canvas = renderer.domElement
  canvas.setAttribute('aria-label', '六轴机器人数字孪生场景')
  el.appendChild(canvas)
  const scene = new T.Scene()
  scene.background = new T.Color(0xeff3f8)
  // 四个参数依次是垂直视场角、宽高比、近裁剪面、远裁剪面。宽高比稍后随容器更新。
  const camera = new T.PerspectiveCamera(30, 1, 0.025, 80)
  // 金属材质需要可反射的周围环境。预过滤会为不同粗糙度准备不同清晰度的反射。
  const pmrem = new T.PMREMGenerator(renderer)
  const room = new RoomEnvironment()
  const env = pmrem.fromScene(room, 0.04)
  scene.environment = env.texture
  scene.environmentIntensity = 0.56
  room.dispose()
  pmrem.dispose()
  // 主光决定投影方向。方向光的阴影相机要覆盖整个工站，范围太大会摊薄纹理精度。
  const sun = new T.DirectionalLight(0xfffbf6, 2.38)
  sun.position.set(2.6, 5.5, 3.6)
  sun.castShadow = true
  sun.shadow.mapSize.setScalar(software ? 1024 : 2048)
  Object.assign(sun.shadow.camera, { top: 2.7, bottom: -2.7, left: -3.25, right: 3.25, near: 0.1, far: 15 })
  sun.shadow.bias = -0.00027
  sun.shadow.normalBias = 0.004
  const rim = new T.DirectionalLight(0xe2eeff, 1.43)
  rim.position.set(-2, 2, -3)
  scene.add(sun, rim, new T.HemisphereLight(0xf4f9ff, 0xb3bece, 0.47))
  const cell = makeCell(scene)
  const robot = makeRobot(scene)
  // 轨道控制器绕 target 旋转。限制最大极角，避免相机绕到地板下面。
  const controls = new OrbitControls(camera, canvas)
  controls.enableDamping = true
  controls.dampingFactor = 0.12
  controls.maxPolarAngle = Math.PI * 0.488
  controls.minDistance = 0.74
  controls.maxDistance = 11
  controls.zoomSpeed = 0.78
  const target = new T.Vector3(0.67, 0.527, 0.09)
  const endPos = new T.Vector3()
  let view: View = '默认视角'
  let manual = false,
    transition = false
  function reframe(v: View, immediate = false) {
    view = v
    manual = false
    const dir = new T.Vector3(...angles[view]).normalize()
    // 透视投影中，可见高度等于 2 × 距离 × tan(半视场角)。反推距离时还要考虑横向是否装得下。
    // 竖屏时宽高比更小，4.28 除以宽高比会把镜头拉远。
    const dist = Math.max(3.06, 4.28 / camera.aspect) / (2 * Math.tan((camera.fov * Math.PI) / 360))
    endPos.copy(dir.multiplyScalar(dist)).add(target)
    if (immediate) {
      camera.position.copy(endPos)
      controls.target.copy(target)
      controls.update()
    }
    transition = !immediate
  }
  controls.addEventListener('start', () => {
    manual = true
    transition = false
  })
  const gridMap = cell.ground.material.map
  let needsDraw = true
  // CSS 尺寸决定布局，像素比决定实际绘制分辨率。面板隐藏时高度可能为零，先检查再算宽高比。
  const resize = () => {
    const { clientWidth: w, clientHeight: h } = el
    if (!w || !h) return
    needsDraw = true
    renderer.setPixelRatio(Math.min(devicePixelRatio, software ? 1 : 1.8))
    renderer.setSize(w, h)
    camera.aspect = w / h
    // 改变相机参数后要重算投影矩阵，否则圆形可能被拉成椭圆。
    camera.updateProjectionMatrix()
    if (!manual) reframe(view, true)
    const d = camera.position.distanceTo(controls.target)
    scene.fog = new T.Fog(0xeff3f8, d + 1.3, d + 5.5)
  }
  // 观察容器而非只监听窗口，侧栏宽度改变和切换全屏也可能改变画布尺寸。
  const observer = new ResizeObserver(resize)
  observer.observe(el)
  resize()
  const dirs = [new T.Vector3(1, 0, 0), new T.Vector3(0, 1, 0), new T.Vector3(0, 0, 1)]
  const axes = el.parentElement?.querySelectorAll<SVGGElement>('.axes > g')
  // 世界轴本身不动。用相机旋转的逆变换把轴方向转到观察者坐标，再取 x、y 画到 SVG 上。
  function compass() {
    const rot = camera.quaternion.clone().invert()
    dirs.forEach((v, i) => {
      const p = v.clone().applyQuaternion(rot)
      const g = axes?.[i]
      g?.children[0].setAttribute('x2', String(32 + p.x * 20))
      g?.children[0].setAttribute('y2', String(32 - p.y * 20))
      g?.children[1].setAttribute('x', String(32 + p.x * 29))
      g?.children[1].setAttribute('y', String(35 - p.y * 29))
    })
  }
  let from: Frame | undefined,
    to: Frame | undefined,
    stamp = 0
  const tcp = new T.Vector3()
  controls.addEventListener('change', () => {
    needsDraw = true
    if (scene.fog instanceof T.Fog) {
      const d = camera.position.distanceTo(controls.target)
      scene.fog.near = d + 1.3
      scene.fog.far = d + 5.5
    }
  })
  let lastKey = ''
  // 浏览器传入的 now 是毫秒计时。先读取帧，再插值、更新模型，最后提交绘制。
  function render(now: number) {
    const next = read()
    if (!next) return
    // 网络采样通常比屏幕刷新慢。仅当读到新的帧对象时才移动插值起点并重置计时。
    if (next !== to) {
      from = to ?? next
      to = next
      stamp = now
    }
    if (!from || !to) return
    // 把两条采样之间的时间映射到 0～1。长距离拖动时间轴时直接跳到新姿态，避免错误地扫过中间工位。
    const t =
      software || Math.abs(to.time - from.time) > 150
        ? 1
        : clamp((now - stamp) / Math.max(1, Math.min(70, to.time - from.time)))
    const current = layers()
    if (transition) {
      controls.target.lerp(target, 0.16)
      camera.position.lerp(endPos, 0.16)
      if (camera.position.distanceTo(endPos) < 0.001) transition = false
    }
    controls.update()
    const q = blend(from.q, to.q, t)
    const grip = mix(from.grip, to.grip, t)
    // 相同姿态可能处于不同工序，例如夹爪刚松开。比较时也要包括槽位、模式和故障灯状态。
    const key = [...q, grip, to.phase, to.slot, to.mode, to.running, to.fault].join(',')
    if (!needsDraw && key === lastKey) return
    lastKey = key
    robot.update(q, grip)
    // 先应用关节角，再从层级中读实际绘制的工具中心。这样工件和夹爪在插值期间也能同步。
    robot.tcp.getWorldPosition(tcp)
    cell.update(to, tcp.toArray(), current.path)
    if (current.grid !== !!cell.ground.material.map) {
      cell.ground.material.map = current.grid ? gridMap : null
      cell.ground.material.color.set(current.grid ? 0xffffff : 0xe1e6ec)
      cell.ground.material.needsUpdate = true
    }
    cell.markings.visible = current.marks
    renderer.render(scene, camera)
    compass()
    needsDraw = false
  }
  renderer.setAnimationLoop(render)
  return {
    reframe,
    redraw: () => {
      needsDraw = true
    },
    exportModel: async () => {
      // 立即冻结变换和动态软管，异步编码时不影响实时视图。
      // 导出只保留设备和可见工件。clone 会共享几何数据，所以会变形的软管还要单独复制几何体。
      const snapshot = new T.Scene()
      const objects = [robot.base, cell.statics, ...cell.parts.filter((p) => p.visible)]
      objects.forEach((o) => snapshot.add(o.clone(true)))
      snapshot.traverse((o) => {
        if (o instanceof T.Mesh && o.geometry instanceof T.TubeGeometry) o.geometry = o.geometry.clone()
      })
      const { GLTFExporter } = await import('three/examples/jsm/exporters/GLTFExporter.js')
      // binary 选择单文件 GLB，trs 保留平移、旋转、缩放三个分量，便于在建模软件里观察关节。
      const binary = await new GLTFExporter().parseAsync(snapshot, { binary: true, trs: true })
      if (!(binary instanceof ArrayBuffer)) throw new Error('GLB encoding failed')
      const a = document.createElement('a')
      a.href = URL.createObjectURL(new Blob([binary], { type: 'model/gltf-binary' }))
      a.download = 'AXIS-AR6-' + Date.now() + '.glb'
      a.click()
      window.setTimeout(() => URL.revokeObjectURL(a.href), 10000)
    },
    capture: () => {
      renderer.render(scene, camera)
      const a = document.createElement('a')
      a.href = canvas.toDataURL('image/png')
      a.download = 'AXIS-' + Date.now() + '.png'
      a.click()
    },
    // 停止动画后再释放对象，避免循环继续访问已经销毁的显卡资源。
    dispose: () => {
      observer.disconnect()
      renderer.setAnimationLoop(null)
      controls.dispose()
      scene.traverse((o) => {
        if (o instanceof T.Mesh) {
          o.geometry.dispose()
          o.material.map?.dispose()
          o.material.dispose()
        }
      })
      gridMap?.dispose()
      env.dispose()
      sun.shadow.dispose()
      renderer.dispose()
      canvas.remove()
    },
  }
}
