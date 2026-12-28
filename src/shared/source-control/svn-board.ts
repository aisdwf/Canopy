import type { SvnExecutableSource } from '../svn/bundled-svn'

export type SvnProject = {
  id: string
  name: string
  url: string
  username: string
}

export type SvnChange = {
  path: string
  action: 'A' | 'D' | 'M' | 'R'
  directory: boolean
}

export type SvnRevision = {
  revision: number
  author: string
  date: string
  message: string
  changes: SvnChange[]
}

export type SvnBoardApi = {
  list(): Promise<{ projects: SvnProject[]; installed: boolean; source?: SvnExecutableSource }>
  save(
    project: Omit<SvnProject, 'id'> & { id?: string; password: string; reuse?: string }
  ): Promise<SvnProject>
  remove(id: string): Promise<void>
  log(id: string, before?: number): Promise<SvnRevision[]>
  diff(id: string, revision: number, change: SvnChange): Promise<string>
}
