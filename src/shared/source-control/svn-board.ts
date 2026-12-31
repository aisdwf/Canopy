import type { SvnExecutableSource } from '../svn/bundled-svn'

export type SvnConnection = {
  id: string
  url: string
  username: string
  temporary?: boolean
}

export type SvnProject = SvnConnection & { name: string; connectionId: string }

export type SvnDirectory = { id: string; name: string; path: string }
export type SvnBrowser = {
  root: string
  uuid: string
  parents: SvnDirectory[]
  directory: SvnDirectory
}
export type SvnClient = {
  source: SvnExecutableSource
  version: string
}
export type SvnBoardState = {
  connections: SvnConnection[]
  projects: SvnProject[]
  client?: SvnClient
  clientError?: string
  storageError?: string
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
}

export type SvnBoardApi = {
  list(): Promise<SvnBoardState>
  connect(input: {
    url: string
    username: string
    password: string
    reuse?: string
  }): Promise<string>
  open(id: string): Promise<SvnBrowser>
  directories(id: string): Promise<SvnDirectory[]>
  disconnect(id: string): Promise<void>
  watch(ids: string[]): Promise<string>
  remove(id: string): Promise<void>
  removeConnection(id: string): Promise<void>
  log(id: string, before?: number, latestOnly?: boolean): Promise<SvnRevision[]>
  changes(id: string, revision: number): Promise<SvnChange[]>
  diff(id: string, revision: number, change: SvnChange): Promise<string>
}
