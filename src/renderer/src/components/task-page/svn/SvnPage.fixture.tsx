import { defineFixture } from '../../../component-fixtures/component-fixture'
import SvnPage from './SvnPage'

function setup() {
  window.api.svnBoard = {
    ...window.api.svnBoard,
    list: async () => ({
      installed: true,
      projects: ['客户端', '服务端', '编辑器'].map((name, index) => ({
        id: String(index),
        url: `https://svn.example.test/product/${index}/trunk`,
        name,
        username: 'reader'
      }))
    }),
    log: async () =>
      [
        '修复登录超时后未显示提示的问题',
        '更新资源索引',
        '调整连接状态刷新逻辑',
        '优化日志查询分页'
      ].map((message, index) => ({
        revision: 1058 - index,
        author: ['林静', 'Jason', 'Liam', 'Wang'][index],
        date: '2026-12-27T08:35:44Z',
        message,
        changes: [
          { path: 'src/login.ts', action: 'M' as const, directory: false },
          { path: 'src/auth.ts', action: 'A' as const, directory: false },
          { path: 'src/legacy.ts', action: 'D' as const, directory: false }
        ]
      })),
    diff: async () =>
      'Index: src/login.ts\n===============================================\n--- src/login.ts (revision 1057)\n+++ src/login.ts (revision 1058)\n@@ -1 +1 @@\n-const timeout = 3000\n+const timeout = 5000'
  }
}
export const history = defineFixture({
  width: 1080,
  setup,
  render: () => (
    <div className="h-[38rem]">
      <SvnPage />
    </div>
  ),
  interact: (frame) => {
    frame.querySelector<HTMLButtonElement>('button[title="src/login.ts"]')?.click()
  }
})
export const narrow = defineFixture({ ...history, width: 430 })
export const settings = defineFixture({
  ...history,
  width: 640,
  interact: (frame) => {
    frame.querySelector<HTMLButtonElement>('button[aria-label="项目设置"]')?.click()
  }
})
