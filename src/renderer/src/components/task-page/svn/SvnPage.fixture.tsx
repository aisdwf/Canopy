import { defineFixture } from '../../../component-fixtures/component-fixture'
import SvnPage from './SvnPage'

function setup() {
  window.api.svnBoard = {
    ...window.api.svnBoard,
    list: async () => ({
      client: { source: 'bundled', version: '1.14.5' },
      projects: ['客户端', '服务端', '编辑器'].map((name, index) => ({
        id: String(index),
        url: `https://svn.example.test/product/${index}/trunk`,
        name,
        connectionUrl: 'https://svn.example.test/product',
        username: 'reader'
      }))
    }),
    connect: async ({ url }) => ({
      root: url,
      uuid: 'fixture',
      directory: { id: 'root', name: 'product', path: '/' }
    }),
    directories: async (id) =>
      (id === 'root' ? ['trunk', 'branches', 'tags'] : ['Client', 'Server', 'Tools']).map(
        (name) => ({ id: name, name, path: id === 'root' ? `/${name}` : `/trunk/${name}` })
      ),
    disconnect: async () => undefined,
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
        message
      })),
    changes: async () => [
      { path: 'src/login.ts', action: 'M' as const, directory: false },
      { path: 'src/auth.ts', action: 'A' as const, directory: false },
      { path: 'src/legacy.ts', action: 'D' as const, directory: false }
    ],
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
    frame.querySelector<HTMLButtonElement>('button[aria-label="管理目录"]')?.click()
  }
})

export const browse = defineFixture({
  ...history,
  interact: async (frame) => {
    async function click(selector: string) {
      frame.querySelector<HTMLButtonElement>(selector)?.click()
      await new Promise(requestAnimationFrame)
    }
    await click('button[aria-label="管理目录"]')
    await click('button[type="submit"]')
    await click('button[title="/trunk"]')
    await click('button[aria-label="/trunk/Client"]')
    await click('button[aria-label="/trunk/Server"]')
  }
})

export const connect = defineFixture({
  ...history,
  width: 640,
  setup: () => {
    setup()
    window.api.svnBoard.list = async () => ({
      client: { source: 'bundled', version: '1.14.5' },
      projects: []
    })
  },
  interact: undefined
})
