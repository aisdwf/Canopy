import { realpath } from 'node:fs/promises'
import { isAbsolute } from 'node:path'

export async function projectShell(command: string, protectedPaths: readonly string[]) {
  const roots = new Set<string>()
  for (const path of protectedPaths) {
    if (!isAbsolute(path)) {
      throw new Error('Invalid project directory')
    }
    roots.add(await realpath(path))
  }
  if (process.platform === 'darwin') {
    const parameters: string[] = []
    const rules = ['(version 1)', '(allow default)']
    for (const [index, path] of [...roots].entries()) {
      const key = `SIBLING_${index}`
      parameters.push('-D', `${key}=${path}`)
      rules.push(`(deny file-write* (subpath (param "${key}")))`)
    }
    return {
      file: '/usr/bin/sandbox-exec',
      args: [...parameters, '-p', rules.join('\n'), '/bin/sh', '-c', command]
    }
  }
  if (process.platform === 'linux') {
    const args = ['--die-with-parent', '--bind', '/', '/']
    for (const path of roots) {
      args.push('--ro-bind', path, path)
    }
    return { file: '/usr/bin/bwrap', args: [...args, '--', '/bin/sh', '-c', command] }
  }
  throw new Error('此系统无法隔离兄弟仓库的 Shell 写入，请使用工作区文件工具。')
}
