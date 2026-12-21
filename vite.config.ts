// 生产构建的拆包规则。开发时的 HTTP 和 WebSocket 入口在 server/index.ts。
import { defineConfig } from 'vite'

export default defineConfig({
  build: {
    rollupOptions: {
      output: {
        // 打包器逐个传入模块路径。返回同一个名字的模块归入同一个代码块。
        // 先匹配具体的 three.core，再匹配更宽泛的 three/build，否则核心模块会被提前归类。
        manualChunks(id) {
          if (id.includes('/three/build/three.core')) return 'three-core'
          if (id.includes('/three/build/')) return 'webgl'
          if (id.includes('/react-dom/') || id.includes('/react/')) return 'react'
        },
      },
    },
  },
})
