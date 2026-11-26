export type ServerCore =
  | 'paper'
  | 'purpur'
  | 'folia'
  | 'velocity'
  | 'vanilla'
  | 'fabric'
  | 'forge'
  | 'neoforge'

export const ALL_CORES: ServerCore[] = [
  'paper',
  'purpur',
  'folia',
  'vanilla',
  'fabric',
  'forge',
  'neoforge',
  'velocity'
]

export type ServerStatus = 'stopped' | 'installing' | 'starting' | 'running' | 'stopping'

export interface LaunchSettings {
  aikar: boolean
  zgc: boolean
  jmx: boolean
  javaMajor: number | null // null = авто (по версии Minecraft)
  jvmArgs: string
  serverArgs: string
  autoRestart: boolean
}

export interface ServerConfig {
  id: string
  name: string
  core: ServerCore
  mcVersion: string
  dir: string
  minRamMb: number
  maxRamMb: number
  createdAt: number
  installed: boolean
  javaMajor?: number
  javaPath?: string
  jarName?: string
  runArgsFile?: string
  coreVersion?: string
  launch: LaunchSettings
}

export interface InstallProgress {
  id: string
  stage: 'preparing' | 'downloading' | 'java' | 'core' | 'done' | 'error'
  received: number
  total: number
  message?: string
}