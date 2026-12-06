import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'

// 构建产物 dist/ 由 Spring Boot 作为静态资源托管在同一端口；
// 因此 base 固定为根路径 '/'，接口走同源相对路径 /api。
export default defineConfig({
  plugins: [vue()],
  base: '/',
  server: {
    port: 5173,
    proxy: {
      '/api': {
        target: 'http://localhost:8090',
        changeOrigin: true
      }
    }
  },
  build: {
    outDir: 'dist',
    assetsDir: 'assets',
    emptyOutDir: true
  }
})
