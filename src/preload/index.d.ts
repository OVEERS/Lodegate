import { ElectronAPI } from '@electron-toolkit/preload'

declare global {
  type ServerStatus = 'stopped' | 'installing' | 'starting' | 'running' | 'stopping'
  type CoreId =
    'paper' | 'purpur' | 'folia' | 'velocity' | 'vanilla' | 'fabric' | 'forge' | 'neoforge'

  interface AppSettings {
    language: 'ru' | 'en'
    minimizeToTray: boolean
    telemetry: boolean
  }

  interface LaunchSettings {
    aikar: boolean
    zgc: boolean
    jmx: boolean
    javaMajor: number | null
    jvmArgs: string
    serverArgs: string
    autoRestart: boolean
  }

  interface ServerConfig {
    id: string
    name: string
    core: CoreId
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

  interface InstallProgress {
    id: string
    stage: 'preparing' | 'downloading' | 'java' | 'core' | 'done' | 'error'
    received: number
    total: number
    message?: string
  }

  interface ServerStats {
    ramMb: number
    cpu: number
    tps: number | null
  }

  interface FileEntry {
    name: string
    isDir: boolean
    size: number
  }

  interface FileOpResult {
    ok: boolean
    error?: string
  }

  interface PlayerHistoryEntry {
    name: string
    action: 'joined' | 'left'
    at: number
  }

  interface PlayerLists {
    whitelist: { uuid: string; name: string }[]
    operators: { uuid: string; name: string }[]
    bans: { uuid: string; name: string }[]
    history: PlayerHistoryEntry[]
  }

  interface WorldList {
    active: string
    worlds: string[]
    datapacks: string[]
    settings: { seed: string; type: string; structures: boolean }
  }

  type ModClientSupport = 'client-only' | 'server-compatible' | 'unknown'

  interface ManagedMod {
    name: string
    enabled: boolean
    kind: 'plugin' | 'mod'
    sha1: string
    iconUrl: string | null
    clientSupport: ModClientSupport
  }

  interface TunnelPortMapping {
    externalHost: string
    externalPort: number
    internalHost: string
    internalPort: number
    protocol: 'TCP' | 'UDP'
  }

  interface TunnelInvite {
    id: string
    serverAddress: string
    publicAddress: string
    protocol: 'tcp' | 'udp' | 'both'
    remotePort: number
    createdAt: number
    active: boolean
  }

  interface TunnelRelayState {
    status: 'stopped' | 'starting' | 'running' | 'stopping' | 'error'
    error: string | null
    bindPort: number | null
    portStart: number | null
    portEnd: number | null
    maxInvites: number | null
    maxConnections: number | null
    bandwidthLimitMBps: number | null
    metrics: {
      clients: number
      proxies: number
      connections: number
      trafficInBytes: number
      trafficOutBytes: number
      updatedAt: number | null
      error: string | null
    }
    output: string[]
    invites: TunnelInvite[]
  }

  interface TunnelClientState {
    status: 'stopped' | 'starting' | 'running' | 'stopping' | 'error'
    error: string | null
    serverAddress: string | null
    publicAddress: string | null
    serverPort: number | null
    protocol: 'tcp' | 'udp' | 'both' | null
    remotePort: number | null
    localPort: number | null
    localAddress: string | null
    useEncryption: boolean
    useCompression: boolean
    useProxyProtocol: boolean
    localUdpPort: number | null
    serverId: string | null
    serverName: string | null
    latencyMs: number | null
    latencyError: boolean
    output: string[]
  }

  interface TunnelFrpState {
    relay: TunnelRelayState
    client: TunnelClientState
  }

  interface ModrinthProject {
    project_id: string
    slug: string
    title: string
    description: string
    downloads: number
    icon_url: string | null
    categories: string[]
  }

  interface ModrinthVersion {
    id: string
    version_number: string
    game_versions: string[]
    loaders: string[]
  }

  interface Window {
    electron: ElectronAPI
    api: {
      settings: {
        get: () => Promise<AppSettings>
        set: (patch: Partial<AppSettings>) => Promise<AppSettings>
      }
      servers: {
        list: () => Promise<ServerConfig[]>
        add: (
          data: Omit<ServerConfig, 'id' | 'createdAt' | 'installed' | 'launch'>
        ) => Promise<ServerConfig>
        detectImport: (dir: string) => Promise<{
          name: string
          core: CoreId | null
          mcVersion: string | null
        }>
        importServer: (data: {
          name: string
          core: CoreId
          mcVersion: string
          dir: string
        }) => Promise<ServerConfig>
        remove: (id: string, deleteFiles: boolean) => Promise<ServerConfig[]>
        defaultDir: () => Promise<string>
        pickFolder: () => Promise<string | null>
      }
      backups: {
        list: (id: string) => Promise<{ id: string; createdAt: number }[]>
        create: (id: string) => Promise<{ id: string; createdAt: number }>
        restore: (id: string, backupId: string) => Promise<{ ok: boolean }>
        clone: (id: string, name: string) => Promise<ServerConfig>
      }
      players: {
        list: (id: string) => Promise<PlayerLists>
        action: (
          id: string,
          action: string,
          name?: string
        ) => Promise<{ ok: boolean; server: string }>
      }
      worlds: {
        list: (id: string) => Promise<WorldList>
        add: (
          id: string,
          name: string,
          settings: { seed: string; type: string; structures: boolean }
        ) => Promise<{ ok: boolean; active: string }>
        select: (id: string, name: string) => Promise<{ ok: boolean }>
        remove: (id: string, name: string) => Promise<{ ok: boolean }>
        reset: (id: string) => Promise<{ ok: boolean; active: string }>
        addDatapack: (id: string) => Promise<{ ok: boolean; error?: string }>
        removeDatapack: (id: string, name: string) => Promise<{ ok: boolean }>
      }
      mods: {
        list: (id: string) => Promise<{ entries: ManagedMod[]; analysisError?: string }>
        toggle: (id: string, name: string, enabled: boolean) => Promise<{ ok: boolean }>
        search: (
          id: string,
          query: string,
          offset?: number
        ) => Promise<{ hits: ModrinthProject[]; total_hits: number }>
        versions: (id: string, projectId: string) => Promise<ModrinthVersion[]>
        install: (
          id: string,
          versionId: string
        ) => Promise<{ installed: string[]; dependencies: number }>
        installBedrockBridge: (
          id: string,
          useFloodgate: boolean
        ) => Promise<{ installed: string[]; viaVersionInstalled: boolean }>
        configureBedrockBridge: (
          id: string,
          bedrockPort: number,
          authMode: 'online' | 'floodgate'
        ) => Promise<{ port: number; authMode: 'online' | 'floodgate'; backupPath: string | null }>
        importPack: (
          id: string
        ) => Promise<{ cancelled: boolean; backupId?: string; files?: number }>
        exportMrpack: (id: string) => Promise<{ cancelled: boolean; path?: string }>
        exportServerPack: (id: string) => Promise<{ cancelled: boolean; path?: string }>
      }
      tunnels: {
        externalIp: () => Promise<string>
        localIp: () => Promise<string | null>
        checkPort: (port: number, shareAddress: boolean) => Promise<{ ip: string; online: boolean }>
        mapPort: (port: number, allowRouterChange: boolean) => Promise<TunnelPortMapping>
        unmapPort: (port: number) => Promise<void>
        state: () => Promise<TunnelPortMapping[]>
        frpState: () => Promise<TunnelFrpState>
        startRelay: (options: {
          bindPort: number
          portStart: number
          portEnd: number
          maxInvites: number
          maxConnections: number
          bandwidthLimitMBps: number
        }) => Promise<TunnelRelayState>
        stopRelay: () => Promise<TunnelRelayState>
        createInvite: (
          host: string,
          publicAddress: string,
          protocol: 'tcp' | 'udp' | 'both'
        ) => Promise<TunnelInvite | null>
        revokeInvite: (id: string) => Promise<TunnelRelayState>
        importInvite: () => Promise<{
          cancelled: boolean
          serverAddress?: string
          publicAddress?: string
          serverPort?: number
          protocol?: 'tcp' | 'udp' | 'both'
          remotePort?: number
        }>
        startClient: (options: {
          localPort: number
          localUdpPort?: number
          serverId?: string | null
          localAddress?: string
          useEncryption?: boolean
          useCompression?: boolean
          useProxyProtocol?: boolean
        }) => Promise<TunnelClientState>
        stopClient: () => Promise<TunnelClientState>
        copyText: (value: string) => Promise<boolean>
        saveLogs: (value: string) => Promise<{ cancelled: boolean; path?: string }>
        onFrpState: (callback: (state: TunnelFrpState) => void) => () => void
      }
      versions: {
        list: (core: CoreId) => Promise<string[]>
        matrix: () => Promise<Record<string, string[]>>
        jar: (
          core: CoreId,
          version: string
        ) => Promise<{
          url: string
          fileName: string
          build?: number
          coreVersion?: string
          installer?: boolean
        }>
        java: (version: string) => Promise<number>
      }
      install: {
        start: (id: string) => Promise<{ ok: boolean; error?: string }>
        onProgress: (callback: (p: InstallProgress) => void) => () => void
      }
      runner: {
        start: (id: string) => Promise<{ ok: boolean; error?: string }>
        stop: (id: string) => Promise<void>
        command: (id: string, command: string) => Promise<void>
        state: (id: string) => Promise<{
          status: ServerStatus
          log: string[]
          players: string[]

          stats: ServerStats
          maxPlayers: number
        }>
        eulaStatus: (id: string) => Promise<boolean>
        acceptEula: (id: string) => Promise<boolean>
        onLog: (callback: (d: { id: string; line: string }) => void) => () => void
        onStatus: (callback: (d: { id: string; status: ServerStatus }) => void) => () => void
        onPlayers: (callback: (d: { id: string; players: string[] }) => void) => () => void
        onStats: (callback: (d: { id: string } & ServerStats) => void) => () => void
      }
      props: {
        exists: (id: string) => Promise<boolean>
        read: (id: string) => Promise<{ exists: boolean; values: Record<string, string> }>
        write: (id: string, patch: Record<string, string>) => Promise<boolean>
      }
      files: {
        list: (
          id: string,
          rel: string
        ) => Promise<{ ok: boolean; error?: string; entries: FileEntry[] }>
        read: (
          id: string,
          rel: string,
          mode?: 'normal' | 'force'
        ) => Promise<{
          ok: boolean
          error?: string
          kind?: 'text' | 'forced' | 'image'
          content?: string
          dataUrl?: string
          truncated?: boolean
        }>

        write: (id: string, rel: string, content: string) => Promise<FileOpResult>
        create: (id: string, rel: string, isDir: boolean) => Promise<FileOpResult>
        remove: (id: string, rel: string) => Promise<FileOpResult>
      }
      launch: {
        info: () => Promise<{ javas: number[]; totalRamMb: number }>
        preview: (
          id: string,
          minRamMb: number,
          maxRamMb: number,
          launch: LaunchSettings
        ) => Promise<string>
        save: (
          id: string,
          minRamMb: number,
          maxRamMb: number,
          launch: LaunchSettings
        ) => Promise<FileOpResult>
      }
    }
  }
}
