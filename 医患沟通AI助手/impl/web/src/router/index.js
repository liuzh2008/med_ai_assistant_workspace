import { createRouter, createWebHashHistory } from 'vue-router'
import HomeView from '../views/HomeView.vue'
import SessionView from '../views/SessionView.vue'
import ReportView from '../views/ReportView.vue'
import PlaybackView from '../views/PlaybackView.vue'

const routes = [
  { path: '/', name: 'home', component: HomeView },
  { path: '/session/:id', name: 'session', component: SessionView, props: true },
  { path: '/report/:id', name: 'report', component: ReportView, props: true },
  { path: '/playback/:id', name: 'playback', component: PlaybackView, props: true },
  { path: '/:pathMatch(.*)*', redirect: '/' }
]

const router = createRouter({
  // Spring Boot 静态托管 + 刷新安全：使用 hash 模式
  history: createWebHashHistory(),
  routes,
  scrollBehavior() {
    return { top: 0 }
  }
})

export default router
