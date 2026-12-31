import { useState } from 'react'
import { prefixSchema, prefixStorageKey } from './issue-worktree-name'
import { useBoardStorage } from './use-board-data'
import { Checkbox } from '@/components/ui/checkbox'
import { Input } from '@/components/ui/input'

export function useRepositoryPrefixes(scope: string) {
  const prefixes = useBoardStorage(prefixStorageKey(JSON.parse(scope)[0]), prefixSchema, {})
  const [aliases, setAliases] = useState(prefixes.value)
  const [prefixError, setPrefixError] = useState('')
  function savePrefixes() {
    const entries = Object.entries(aliases).filter(([, value]) => value)
    const parsed = prefixSchema.safeParse(Object.fromEntries(entries))
    if (!parsed.success || new Set(entries.map(([, value]) => value)).size !== entries.length) {
      setPrefixError('请为每个仓库设置不同的英文前缀，最多 16 个字母。')
      return false
    }
    if (!prefixes.save(parsed.data)) {
      setPrefixError('无法保存命名前缀')
      return false
    }
    return true
  }
  function onPrefix(repo: string, value: string) {
    setPrefixError('')
    setAliases({ ...aliases, [repo]: value })
  }
  return { aliases, prefixError, onPrefix, savePrefixes }
}

export function BoardRepositoryList({
  choices,
  query,
  repos,
  setRepos,
  aliases,
  onPrefix,
  prefixError
}: {
  choices: string[]
  query: string
  repos: string[]
  setRepos: (repos: string[]) => void
  aliases: Record<string, string>
  onPrefix: (repo: string, value: string) => void
  prefixError: string
}) {
  return (
    <>
      <p className="text-xs text-muted-foreground">
        工作树命名前缀可填 rt、ui 等，留空使用组织名和仓库名。
      </p>
      {prefixError && (
        <p role="alert" className="text-xs text-destructive">
          {prefixError}
        </p>
      )}
      <div className="scrollbar-sleek max-h-64 shrink-0 overflow-y-auto">
        {choices
          .filter((name) => name.toLowerCase().includes(query.toLowerCase()))
          .map((name) => (
            <div
              key={name}
              className="flex items-center gap-2 rounded-md px-2 py-1.5 hover:bg-accent"
            >
              <label className="flex min-w-0 flex-1 cursor-pointer items-center gap-2">
                <Checkbox
                  checked={repos.includes(name)}
                  onCheckedChange={(checked) =>
                    setRepos(checked ? [...repos, name] : repos.filter((repo) => repo !== name))
                  }
                />
                <span className="wrap-anywhere">{name}</span>
              </label>
              <Input
                className="w-24 font-mono"
                placeholder="前缀"
                aria-label={`${name} 命名前缀`}
                value={aliases[name.toLowerCase()] ?? ''}
                onChange={(event) => {
                  onPrefix(name.toLowerCase(), event.target.value.trim().toLowerCase())
                }}
              />
            </div>
          ))}
      </div>
    </>
  )
}
