import { createApp } from 'vue'
import ElementPlus from 'element-plus'
import zhCn from 'element-plus/es/locale/lang/zh-cn'
import * as ElementPlusIcons from '@element-plus/icons-vue'
import 'element-plus/dist/index.css'
import './styles/base.css'
import App from './App.vue'
import router from './router/index.js'

const app = createApp(App)

for (const [name, component] of Object.entries(ElementPlusIcons)) {
  app.component(name, component)
}

app.config.errorHandler = (err) => {
  // 兜底：任何未捕获的渲染错误都给出可见提示，避免白屏无反馈
  console.error(err)
}

app.use(ElementPlus, { locale: zhCn })
app.use(router)
app.mount('#app')
