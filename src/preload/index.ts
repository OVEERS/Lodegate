import { contextBridge, ipcRenderer } from 'electron'
import { electronAPI } from '@electron-toolkit/preload'

interface TunnelFrpStatePayload {
  relay: {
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
    invites: {
      id: string
      serverAddress: string
      publicAddress: string
      protocol: 'tcp' | 'udp' | 'both'
      remotePort: number
      createdAt: number
      active: boolean
    }[]
  }
  client: {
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
}

function subscribe<T>(channel: string, callback: (data: T) => void): () => void {
  const listener = (_e: unknown, data: T): void => callback(data)
  ipcRenderer.on(channel, listener)
  return () => ipcRenderer.removeListener(channel, listener)
}

const api = {
  settings: {
    get: () => ipcRenderer.invoke('settings:get'),
    set: (patch: object) => ipcRenderer.invoke('settings:set', patch)
  },
  servers: {
    list: () => ipcRenderer.invoke('servers:list'),
    add: (data: object) => ipcRenderer.invoke('servers:add', data),
    detectImport: (dir: string) => ipcRenderer.invoke('servers:detectImport', dir),
    importServer: (data: object) => ipcRenderer.invoke('servers:import', data),
    remove: (id: string, deleteFiles: boolean) =>
      ipcRenderer.invoke('servers:remove', id, deleteFiles),
    defaultDir: () => ipcRenderer.invoke('servers:defaultDir'),
    pickFolder: () => ipcRenderer.invoke('servers:pickFolder')
  },
  backups: {
    list: (id: string) => ipcRenderer.invoke('backup:list', id),
    create: (id: string) => ipcRenderer.invoke('backup:create', id),
    restore: (id: string, backupId: string) => ipcRenderer.invoke('backup:restore', id, backupId),
    clone: (id: string, name: string) => ipcRenderer.invoke('server:clone', id, name)
  },
  players: {
    list: (id: string) => ipcRenderer.invoke('players:list', id),
    action: (id: string, action: string, name?: string) =>
      ipcRenderer.invoke('players:action', id, action, name)
  },
  worlds: {
    list: (id: string) => ipcRenderer.invoke('worlds:list', id),
    add: (id: string, name: string, settings: object) =>
      ipcRenderer.invoke('worlds:add', id, name, settings),
    select: (id: string, name: string) => ipcRenderer.invoke('worlds:select', id, name),
    remove: (id: string, name: string) => ipcRenderer.invoke('worlds:remove', id, name),
    reset: (id: string) => ipcRenderer.invoke('worlds:reset', id),
    addDatapack: (id: string) => ipcRenderer.invoke('worlds:datapack:add', id),
    removeDatapack: (id: string, name: string) =>
      ipcRenderer.invoke('worlds:datapack:remove', id, name)
  },
  mods: {
    list: (id: string) => ipcRenderer.invoke('mods:list', id),
    toggle: (id: string, name: string, enabled: boolean) =>
      ipcRenderer.invoke('mods:toggle', id, name, enabled),
    search: (id: string, query: string, offset?: number) =>
      ipcRenderer.invoke('modrinth:search', id, query, offset),
    versions: (id: string, projectId: string) =>
      ipcRenderer.invoke('modrinth:versions', id, projectId),
    install: (id: string, versionId: string) =>
      ipcRenderer.invoke('modrinth:install', id, versionId),
    installBedrockBridge: (id: string, useFloodgate: boolean) =>
      ipcRenderer.invoke('mods:bedrock:install', id, useFloodgate),
    configureBedrockBridge: (id: string, bedrockPort: number, authMode: 'online' | 'floodgate') =>
      ipcRenderer.invoke('mods:bedrock:configure', id, bedrockPort, authMode),
    importPack: (id: string) => ipcRenderer.invoke('mods:pack:import', id),
    exportMrpack: (id: string) => ipcRenderer.invoke('mods:pack:export', id),
    exportServerPack: (id: string) => ipcRenderer.invoke('mods:serverpack:export', id)
  },
  tunnels: {
    externalIp: () => ipcRenderer.invoke('tunnels:externalIp'),
    localIp: () => ipcRenderer.invoke('tunnels:localIp'),
    checkPort: (port: number, shareAddress: boolean) =>
      ipcRenderer.invoke('tunnels:checkPort', port, shareAddress),
    mapPort: (port: number, allowRouterChange: boolean) =>
      ipcRenderer.invoke('tunnels:mapPort', port, allowRouterChange),
    unmapPort: (port: number) => ipcRenderer.invoke('tunnels:unmapPort', port),
    state: () => ipcRenderer.invoke('tunnels:state'),
    frpState: () => ipcRenderer.invoke('tunnels:frpState'),
    startRelay: (options: {
      bindPort: number
      portStart: number
      portEnd: number
      maxInvites: number
      maxConnections: number
      bandwidthLimitMBps: number
    }) => ipcRenderer.invoke('tunnels:relayStart', options),
    stopRelay: () => ipcRenderer.invoke('tunnels:relayStop'),
    createInvite: (host: string, publicAddress: string, protocol: 'tcp' | 'udp' | 'both') =>
      ipcRenderer.invoke('tunnels:inviteCreate', host, publicAddress, protocol),
    revokeInvite: (id: string) => ipcRenderer.invoke('tunnels:inviteRevoke', id),
    importInvite: () => ipcRenderer.invoke('tunnels:inviteImport'),
    startClient: (options: {
      localPort: number
      localUdpPort?: number
      serverId?: string | null
      localAddress?: string
      useEncryption?: boolean
      useCompression?: boolean
      useProxyProtocol?: boolean
    }) => ipcRenderer.invoke('tunnels:clientStart', options),
    stopClient: () => ipcRenderer.invoke('tunnels:clientStop'),
    copyText: (value: string) => ipcRenderer.invoke('tunnels:copyText', value),
    saveLogs: (value: string) => ipcRenderer.invoke('tunnels:saveLogs', value),
    onFrpState: (callback: (state: TunnelFrpStatePayload) => void) =>
      subscribe('tunnels:frpState', callback)
  },
  versions: {
    list: (core: string) => ipcRenderer.invoke('versions:list', core),
    matrix: () => ipcRenderer.invoke('versions:matrix'),
    jar: (core: string, version: string) => ipcRenderer.invoke('versions:jar', core, version),
    java: (version: string) => ipcRenderer.invoke('versions:java', version)
  },
  install: {
    start: (id: string) => ipcRenderer.invoke('install:start', id),
    onProgress: (cb: (p: never) => void) => subscribe('install:progress', cb)
  },
  runner: {
    start: (id: string) => ipcRenderer.invoke('server:start', id),
    stop: (id: string) => ipcRenderer.invoke('server:stop', id),
    command: (id: string, command: string) => ipcRenderer.invoke('server:command', id, command),
    state: (id: string) => ipcRenderer.invoke('server:state', id),
    eulaStatus: (id: string) => ipcRenderer.invoke('server:eulaStatus', id),
    acceptEula: (id: string) => ipcRenderer.invoke('server:acceptEula', id),
    onLog: (cb: (d: never) => void) => subscribe('server:log', cb),
    onStatus: (cb: (d: never) => void) => subscribe('server:status', cb),
    onPlayers: (cb: (d: never) => void) => subscribe('server:players', cb),
    onStats: (cb: (d: never) => void) => subscribe('server:stats', cb)
  },
  props: {
    exists: (id: string) => ipcRenderer.invoke('props:exists', id),
    read: (id: string) => ipcRenderer.invoke('props:read', id),
    write: (id: string, patch: object) => ipcRenderer.invoke('props:write', id, patch)
  },
  files: {
    list: (id: string, rel: string) => ipcRenderer.invoke('files:list', id, rel),
    read: (id: string, rel: string, mode?: 'normal' | 'force') =>
      ipcRenderer.invoke('files:read', id, rel, mode),
    write: (id: string, rel: string, content: string) =>
      ipcRenderer.invoke('files:write', id, rel, content),
    create: (id: string, rel: string, isDir: boolean) =>
      ipcRenderer.invoke('files:create', id, rel, isDir),
    remove: (id: string, rel: string) => ipcRenderer.invoke('files:remove', id, rel)
  },
  launch: {
    info: () => ipcRenderer.invoke('launch:info'),
    preview: (id: string, minRamMb: number, maxRamMb: number, launch: object) =>
      ipcRenderer.invoke('launch:preview', id, minRamMb, maxRamMb, launch),
    save: (id: string, minRamMb: number, maxRamMb: number, launch: object) =>
      ipcRenderer.invoke('launch:save', id, minRamMb, maxRamMb, launch)
  }
}

if (process.contextIsolated) {
  try {
    contextBridge.exposeInMainWorld('electron', electronAPI)
    contextBridge.exposeInMainWorld('api', api)
  } catch (error) {
    console.error(error)
  }
} else {
  // @ts-ignore (define in dts)
  window.electron = electronAPI
  // @ts-ignore (define in dts)
  window.api = api
}
