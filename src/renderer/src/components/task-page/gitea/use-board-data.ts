import { useEffect, useRef, useState } from 'react'
import { z } from 'zod'
import type {
  GiteaIssue,
  GiteaSnapshot,
  GiteaTimeline
} from '../../../../../shared/source-control/gitea-board'
import { defaults, doneRanges, stages, type Preferences } from './board-model'

const preferencesSchema = z.object({
  repos: z.array(z.string()),
  days: z.array(z.number().positive()).length(3),
  staleDays: z.number().positive(),
  doneLabels: z.array(z.string()).default(defaults.doneLabels),
  showDone: z.boolean().default(defaults.showDone),
  doneDays: z.literal(doneRanges).catch(defaults.doneDays),
  marks: z.record(
    z.string(),
    z.object({
      stage: z.enum(stages).optional(),
      doneAt: z.number().optional(),
      hidden: z.boolean().optional(),
      note: z.string().optional(),
      duplicate: z.string().optional()
    })
  )
})

export function useBoardStorage<T>(key: string, schema: z.ZodType<T>, fallback: T) {
  const [failed, setFailed] = useState(false)
  const [value, setValue] = useState<T>(() => {
    try {
      const raw = localStorage.getItem(key)
      return raw ? schema.parse(JSON.parse(raw)) : fallback
    } catch {
      return fallback
    }
  })
  useEffect(() => {
    function sync(event: StorageEvent) {
      if (event.key !== key) {
        return
      }
      try {
        setValue(event.newValue ? schema.parse(JSON.parse(event.newValue)) : fallback)
      } catch {
        setFailed(true)
      }
    }
    window.addEventListener('storage', sync)
    return () => window.removeEventListener('storage', sync)
  }, [key, schema, fallback])
  function save(next: T) {
    try {
      localStorage.setItem(key, JSON.stringify(next))
      setValue(next)
      setFailed(false)
      return true
    } catch {
      setFailed(true)
      return false
    }
  }
  return { value, save, failed }
}

export function usePreferences(scope: string) {
  return useBoardStorage<Preferences>(`gitea-board:${scope}`, preferencesSchema, defaults)
}

type Entry = { updated: number; data: GiteaTimeline | null }

export function useTimelines(snapshot: GiteaSnapshot, repos: string[], selected?: GiteaIssue) {
  const latest = useRef(new Map<string, Entry>())
  const inFlight = useRef(new Map<string, Promise<GiteaTimeline | null>>())
  const [cache, setCache] = useState<Map<string, Entry>>(new Map())
  const [revision, setRevision] = useState(0)
  const { scope, issues } = snapshot
  useEffect(() => {
    let cancelled = false
    const queue = issues.filter(
      (item) => item.state === 'open' && (!repos.length || repos.includes(item.repo))
    )
    if (selected) {
      queue.unshift(selected)
    }
    const pending = new Set(queue)
    const results = new Map<string, Entry>()
    for (const item of issues) {
      const entry = latest.current.get(item.id)
      if (entry?.updated === item.updated && entry.data) {
        results.set(item.id, entry)
        pending.delete(item)
      }
    }
    latest.current = results
    setCache(new Map(results))
    let flush: ReturnType<typeof setTimeout> | undefined
    const iterator = pending.values()
    async function worker() {
      for (const item of iterator) {
        if (cancelled) {
          return
        }
        const key = JSON.stringify([item.id, item.updated])
        const requests = inFlight.current
        let request = requests.get(key)
        if (!request) {
          request = window.api.giteaBoard
            .timeline(scope, item.id)
            .catch(() => null)
            .finally(() => {
              if (requests.get(key) === request) {
                requests.delete(key)
              }
            })
          requests.set(key, request)
        }
        const data = await request
        if (cancelled) {
          return
        }
        results.set(item.id, { updated: item.updated, data })
        if (flush === undefined) {
          flush = setTimeout(() => {
            setCache(new Map(results))
            flush = undefined
          }, 100)
        }
      }
    }
    for (let i = 0; i < Math.min(4, pending.size); i++) {
      void worker()
    }
    return () => {
      cancelled = true
      clearTimeout(flush)
    }
  }, [issues, scope, repos, selected, revision])
  function retry() {
    if (selected) {
      latest.current.delete(selected.id)
      inFlight.current.delete(JSON.stringify([selected.id, selected.updated]))
    }
    setRevision((value) => value + 1)
  }
  return { cache, retry }
}
