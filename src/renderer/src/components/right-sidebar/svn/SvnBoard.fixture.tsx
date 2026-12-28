import { defineFixture } from '../../../component-fixtures/component-fixture'
import { WorkingCopyPanel } from './SvnBoard'

export const changes = defineFixture({
  width: 340,
  render: () => (
    <div className="flex h-[38rem]">
      <WorkingCopyPanel
        directory={'C:\\Projects\\示例'}
        run={async (operation) => {
          if (operation.action === 'diff') {
            return {
              action: 'diff',
              path: operation.path,
              diff: 'Index: src/示例.ts\n===================================================================\n--- src/示例.ts (revision 28)\n+++ src/示例.ts (working copy)\n@@ -1 +1 @@\n-export const label = "旧"\n+export const label = "新"'
            }
          }
          return {
            action: 'status',
            directory: 'C:\\Projects\\示例',
            url: 'https://svn.example.test/projects/trunk',
            revision: '28',
            entries: [
              { path: 'src/示例.ts', item: 'modified', props: 'none', conflicted: false },
              { path: 'CHANGELOG.md', item: 'added', props: 'none', conflicted: false },
              { path: 'test/sample.txt', item: 'unversioned', props: 'none', conflicted: false },
              { path: 'src/other.ts', item: 'conflicted', props: 'none', conflicted: true }
            ]
          }
        }}
      />
    </div>
  )
})
