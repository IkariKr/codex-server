// No fetch handler: keep requests and conversation history out of worker caches.
self.addEventListener('push', event => {
  const { kind, locale } = event.data.json()
  const index = locale === 'en' ? 2 : locale === 'zh-TW' ? 1 : 0
  const labels = {
    done: ['任务已完成','工作已完成','Task completed'],
    failed: ['任务失败','工作失敗','Task failed'],
    approval: ['等待审批或输入','等待核准或輸入','Approval or input needed'],
    dot: ['dot 有新消息','dot 有新訊息','New dot message']
  }
  if (!Object.hasOwn(labels,kind)) return
  event.waitUntil(self.registration.showNotification('Codex Server',{body:labels[kind][index],icon:'/icon.svg'}))
})
self.addEventListener('notificationclick', event => {
  event.notification.close()
  event.waitUntil(self.clients.matchAll({type:'window',includeUncontrolled:true}).then(windows => {
    const app = windows.find(w => new URL(w.url).pathname === '/')
    return app ? app.focus() : self.clients.openWindow('/')
  }))
})
