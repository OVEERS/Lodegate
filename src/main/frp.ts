import {
  app,
  BrowserWindow,
  clipboard,
  dialog,
  ipcMain,
  type OpenDialogOptions,
  type SaveDialogOptions
} from 'electron'
import { createHash, randomBytes, randomUUID } from 'crypto'
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync
} from 'fs'
import { createServer, type Server } from 'http'
import { connect, createServer as createTcpServer, isIP } from 'net'
import { join } from 'path'
import { spawn, type ChildProcessWithoutNullStreams } from 'child_process'
import { extractZipEntries } from './archives'
import { loadServers } from './servers'
import { readServerPropertyValues } from './properties'
import { isServerActive } from './runner'
import { verifyPublicEndpoint } from './tunnels'

const FRP_VERSION = '0.72.0'
const TOKEN_META = 'lodegate_invite'
const MAX_DOWNLOAD_BYTES = 64 * 1024 * 1024
const MAX_PLUGIN_BODY_BYTES = 64 * 1024
const MAX_EXPORTED_LOG_BYTES = 2 * 1024 * 1024

const RELEASES: Record<string, { sha256: string }> = {
  'win32-x64': {
    sha256: '5197c1b69564089cdc229fc1260a0e25db1e722b1b7db45fe1542c3c43edf9ae'
  },
  'win32-arm64': {
    sha256: 'e4b83b66c4045971dd9a47cdef16dd02af471aaa6667dd303e63b1a669162927'
  }
}

interface RelayInvite {
  format: 'lodegate.frp-invite'
  version: 1 | 2
  id: string
  serverAddress: string
  publicAddress?: string
  serverPort: number
  authToken: string
  inviteToken: string
  protocol: 'tcp' | 'udp' | 'both'
  remotePort: number
  bandwidthLimitMBps: number
}

interface ManagedInvite {
  id: string
  serverAddress: string
  publicAddress: string
  tokenHash: string
  protocol: 'tcp' | 'udp' | 'both'
  remotePort: number
  createdAt: number
  active: boolean
}

interface RelayConnectionControl {
  pendingReservations: number[]
  queue: Promise<void>
  lastObservedConnections: number
}

interface RelayPluginContext {
  authToken: string
  metricsPort: number
  metricsUser: string
  metricsPassword: string
  maxConnections: number
  bandwidthLimitMBps: number
  invites: Map<string, ManagedInvite>
  proxyOwners: Map<string, string>
  proxyProtocols: Map<string, 'tcp' | 'udp'>
  connectionControl: RelayConnectionControl
}

interface RelayRun extends RelayPluginContext {
  child: ChildProcessWithoutNullStreams
  pluginServer: Server
  tempDirectory: string
  metricsTimer: NodeJS.Timeout | null
  metrics: RelayMetrics
  bindPort: number
  portStart: number
  portEnd: number
  maxInvites: number
  bandwidthLimitMBps: number
  pendingInvitePorts: Set<number>
  status: 'starting' | 'running' | 'stopping' | 'error'
  exitPromise: Promise<void>
  resolveExit: () => void
}

interface ClientRun {
  child: ChildProcessWithoutNullStreams
  tempDirectory: string
  invite: RelayInvite
  localPort: number
  localAddress: string
  useEncryption: boolean
  useCompression: boolean
  useProxyProtocol: boolean
  serverId: string | null
  serverName: string | null
  localUdpPort: number
  latencyMs: number | null
  latencyError: boolean
  latencyTimer: NodeJS.Timeout | null
  status: 'starting' | 'running' | 'stopping' | 'error'
  exitPromise: Promise<void>
  resolveExit: () => void
}

interface PublicInvite {
  id: string
  serverAddress: string
  publicAddress: string
  protocol: 'tcp' | 'udp' | 'both'
  remotePort: number
  createdAt: number
  active: boolean
}

interface RelayState {
  status: 'stopped' | 'starting' | 'running' | 'stopping' | 'error'
  error: string | null
  bindPort: number | null
  portStart: number | null
  portEnd: number | null
  maxInvites: number | null
  maxConnections: number | null
  bandwidthLimitMBps: number | null
  metrics: RelayMetrics
  output: string[]
  invites: PublicInvite[]
}

interface RelayMetrics {
  clients: number
  proxies: number
  connections: number
  trafficInBytes: number
  trafficOutBytes: number
  updatedAt: number | null
  error: string | null
}

interface ClientState {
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
  serverId: string | null
  serverName: string | null
  localUdpPort: number | null
  latencyMs: number | null
  latencyError: boolean
  output: string[]
}

const EMPTY_RELAY_METRICS: RelayMetrics = {
  clients: 0,
  proxies: 0,
  connections: 0,
  trafficInBytes: 0,
  trafficOutBytes: 0,
  updatedAt: null,
  error: null
}

let relayRun: RelayRun | null = null
let relayError: 'FRPS_START_FAILED' | 'FRPS_EXITED' | null = null
let relayStartPending = false
const relayOutput: string[] = []
let importedInvite: RelayInvite | null = null
let clientRun: ClientRun | null = null
let clientError: 'INVITE_INVALID' | 'FRPC_START_FAILED' | 'FRPC_EXITED' | null = null
let clientStartPending = false
const clientOutput: string[] = []
let binariesPromise: Promise<{ frps: string; frpc: string }> | null = null

function platformKey(): string {
  return `${process.platform}-${process.arch}`
}

function platformName(): string {
  const arch = process.arch === 'x64' ? 'amd64' : process.arch
  const os =
    process.platform === 'win32' ? 'windows' : process.platform === 'darwin' ? 'darwin' : 'linux'
  return `frp_${FRP_VERSION}_${os}_${arch}`
}

function binaryDirectory(): string {
  return join(app.getPath('userData'), 'tools', `frp-${FRP_VERSION}`, platformKey())
}

function binaryPath(name: 'frps' | 'frpc'): string {
  return join(binaryDirectory(), `${name}${process.platform === 'win32' ? '.exe' : ''}`)
}

function sha256(value: string): string {
  return createHash('sha256').update(value).digest('hex')
}

async function readArchiveResponse(response: Response): Promise<Buffer> {
  const contentLength = Number(response.headers.get('content-length'))
  if (Number.isFinite(contentLength) && contentLength > MAX_DOWNLOAD_BYTES) {
    throw new Error('FRP_ARCHIVE_TOO_LARGE')
  }
  if (!response.body) throw new Error('FRP_DOWNLOAD_FAILED')
  const reader = response.body.getReader()
  const chunks: Buffer[] = []
  let total = 0
  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      total += value.byteLength
      if (total > MAX_DOWNLOAD_BYTES) {
        await reader.cancel()
        throw new Error('FRP_ARCHIVE_TOO_LARGE')
      }
      chunks.push(Buffer.from(value))
    }
  } finally {
    reader.releaseLock()
  }
  return Buffer.concat(chunks, total)
}

async function downloadAndInstallFrpBinaries(): Promise<{ frps: string; frpc: string }> {
  const release = RELEASES[platformKey()]
  if (!release) throw new Error('FRP_PLATFORM_UNSUPPORTED')
  const frpsPath = binaryPath('frps')
  const frpcPath = binaryPath('frpc')
  if (existsSync(frpsPath) && existsSync(frpcPath)) return { frps: frpsPath, frpc: frpcPath }

  const archiveName = `${platformName()}.zip`
  const archiveUrl = `https://github.com/fatedier/frp/releases/download/v${FRP_VERSION}/${archiveName}`
  let response: Response
  try {
    response = await fetch(archiveUrl, { signal: AbortSignal.timeout(120000) })
  } catch (error) {
    console.error('Не удалось скачать frp', error)
    throw new Error('FRP_DOWNLOAD_FAILED', { cause: error })
  }
  if (!response.ok) throw new Error(`FRP_DOWNLOAD_FAILED_${response.status}`)
  const bytes = await readArchiveResponse(response)
  const actualHash = createHash('sha256').update(bytes).digest('hex')
  if (actualHash !== release.sha256) throw new Error('FRP_CHECKSUM_MISMATCH')

  const root = join(app.getPath('userData'), 'tools', `frp-${FRP_VERSION}`)
  mkdirSync(root, { recursive: true })
  const tempDirectory = mkdtempSync(join(root, '.extract-'))
  const archivePath = join(tempDirectory, archiveName)
  const extractedDirectory = join(tempDirectory, 'bin')
  mkdirSync(extractedDirectory)
  try {
    writeFileSync(archivePath, bytes, { flag: 'wx' })
    await extractZipEntries(
      archivePath,
      extractedDirectory,
      (archivePath) => {
        const parts = archivePath.split('/')
        const isAllowedFile =
          parts.length === 2 &&
          parts[0] === platformName() &&
          ['frps.exe', 'frpc.exe'].includes(parts[1])
        return isAllowedFile ? parts[1] : null
      },
      MAX_DOWNLOAD_BYTES,
      false
    )

    const stagedFrps = join(extractedDirectory, `frps${process.platform === 'win32' ? '.exe' : ''}`)
    const stagedFrpc = join(extractedDirectory, `frpc${process.platform === 'win32' ? '.exe' : ''}`)
    if (!existsSync(stagedFrps) || !existsSync(stagedFrpc)) {
      throw new Error('FRP_ARCHIVE_MISSING_BINARIES')
    }
    if (process.platform !== 'win32') {
      chmodSync(stagedFrps, 0o700)
      chmodSync(stagedFrpc, 0o700)
    }

    const destination = binaryDirectory()
    rmSync(destination, { recursive: true, force: true })
    renameSync(extractedDirectory, destination)
    return { frps: binaryPath('frps'), frpc: binaryPath('frpc') }
  } catch (error) {
    console.error('Не удалось проверить или распаковать frp', error)
    throw error
  } finally {
    rmSync(tempDirectory, { recursive: true, force: true })
  }
}

async function ensureFrpBinaries(): Promise<{ frps: string; frpc: string }> {
  const frpsPath = binaryPath('frps')
  const frpcPath = binaryPath('frpc')
  if (existsSync(frpsPath) && existsSync(frpcPath)) return { frps: frpsPath, frpc: frpcPath }
  if (!binariesPromise) {
    binariesPromise = downloadAndInstallFrpBinaries().finally(() => {
      binariesPromise = null
    })
  }
  return binariesPromise
}

function validatePort(value: unknown): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 1024 || value > 65535) {
    throw new Error('INVALID_FRP_PORT')
  }
  return value
}

function validateRelayOptions(value: unknown): {
  bindPort: number
  portStart: number
  portEnd: number
  maxInvites: number
  maxConnections: number
  bandwidthLimitMBps: number
} {
  if (!value || typeof value !== 'object') throw new Error('INVALID_RELAY_OPTIONS')
  const options = value as Record<string, unknown>
  const bindPort = validatePort(options.bindPort)
  const portStart = validatePort(options.portStart)
  const portEnd = validatePort(options.portEnd)
  if (portStart > portEnd || portEnd - portStart > 999) throw new Error('INVALID_PORT_RANGE')
  if (bindPort >= portStart && bindPort <= portEnd) throw new Error('INVALID_PORT_RANGE')
  if (
    typeof options.maxInvites !== 'number' ||
    !Number.isInteger(options.maxInvites) ||
    options.maxInvites < 1 ||
    options.maxInvites > 100
  ) {
    throw new Error('INVALID_INVITE_LIMIT')
  }
  if (options.maxInvites > portEnd - portStart + 1) throw new Error('INVALID_INVITE_LIMIT')
  if (
    typeof options.maxConnections !== 'number' ||
    !Number.isInteger(options.maxConnections) ||
    options.maxConnections < 1 ||
    options.maxConnections > 1000
  ) {
    throw new Error('INVALID_CONNECTION_LIMIT')
  }
  if (
    typeof options.bandwidthLimitMBps !== 'number' ||
    !Number.isInteger(options.bandwidthLimitMBps) ||
    options.bandwidthLimitMBps < 1 ||
    options.bandwidthLimitMBps > 100
  ) {
    throw new Error('INVALID_BANDWIDTH_LIMIT')
  }
  return {
    bindPort,
    portStart,
    portEnd,
    maxInvites: options.maxInvites,
    maxConnections: options.maxConnections,
    bandwidthLimitMBps: options.bandwidthLimitMBps
  }
}

function publicRelayState(): RelayState {
  if (!relayRun) {
    return {
      status: relayError ? 'error' : 'stopped',
      error: relayError,
      bindPort: null,
      portStart: null,
      portEnd: null,
      maxInvites: null,
      maxConnections: null,
      bandwidthLimitMBps: null,
      metrics: { ...EMPTY_RELAY_METRICS },
      output: relayOutput,
      invites: []
    }
  }
  return {
    status: relayRun.status,
    error: null,
    bindPort: relayRun.bindPort,
    portStart: relayRun.portStart,
    portEnd: relayRun.portEnd,
    maxInvites: relayRun.maxInvites,
    maxConnections: relayRun.maxConnections,
    bandwidthLimitMBps: relayRun.bandwidthLimitMBps,
    metrics: { ...relayRun.metrics },
    output: relayOutput,
    invites: [...relayRun.invites.values()].map(
      ({ id, serverAddress, publicAddress, protocol, remotePort, createdAt, active }) => ({
        id,
        serverAddress,
        publicAddress,
        protocol,
        remotePort,
        createdAt,
        active
      })
    )
  }
}

function publicClientState(): ClientState {
  if (!clientRun) {
    const invite = importedInvite
    return {
      status: clientError ? 'error' : 'stopped',
      error: clientError,
      serverAddress: invite?.serverAddress ?? null,
      publicAddress: invite?.publicAddress ?? null,
      serverPort: invite?.serverPort ?? null,
      protocol: invite?.protocol ?? null,
      remotePort: invite?.remotePort ?? null,
      localPort: null,
      localAddress: null,
      useEncryption: false,
      useCompression: false,
      useProxyProtocol: false,
      serverId: null,
      serverName: null,
      localUdpPort: null,
      latencyMs: null,
      latencyError: false,
      output: clientOutput
    }
  }
  return {
    status: clientRun.status,
    error: null,
    serverAddress: clientRun.invite.serverAddress,
    publicAddress: clientRun.invite.publicAddress ?? null,
    serverPort: clientRun.invite.serverPort,
    protocol: clientRun.invite.protocol,
    remotePort: clientRun.invite.remotePort,
    localPort: clientRun.localPort,
    localAddress: clientRun.localAddress,
    useEncryption: clientRun.useEncryption,
    useCompression: clientRun.useCompression,
    useProxyProtocol: clientRun.useProxyProtocol,
    serverId: clientRun.serverId,
    serverName: clientRun.serverName,
    localUdpPort: clientRun.localUdpPort,
    latencyMs: clientRun.latencyMs,
    latencyError: clientRun.latencyError,
    output: clientOutput
  }
}

function publishState(): void {
  const state = { relay: publicRelayState(), client: publicClientState() }
  for (const window of BrowserWindow.getAllWindows()) {
    if (!window.isDestroyed()) window.webContents.send('tunnels:frpState', state)
  }
}

function tomlString(value: string): string {
  return JSON.stringify(value)
}

function frpsConfig(
  run: Pick<
    RelayRun,
    | 'authToken'
    | 'bindPort'
    | 'portStart'
    | 'portEnd'
    | 'metricsPort'
    | 'metricsUser'
    | 'metricsPassword'
  >,
  pluginPort: number
): string {
  return [
    'bindAddr = "0.0.0.0"',
    `bindPort = ${run.bindPort}`,
    `allowPorts = [{ start = ${run.portStart}, end = ${run.portEnd} }]`,
    'maxPortsPerClient = 2',
    'transport.tls.force = true',
    'auth.method = "token"',
    `auth.token = ${tomlString(run.authToken)}`,
    'metricsServer.addr = "127.0.0.1"',
    `metricsServer.port = ${run.metricsPort}`,
    `metricsServer.user = ${tomlString(run.metricsUser)}`,
    `metricsServer.password = ${tomlString(run.metricsPassword)}`,
    '[[httpPlugins]]',
    'name = "lodegate-invite-check"',
    `addr = ${tomlString(`127.0.0.1:${pluginPort}`)}`,
    'path = "/"',
    'ops = ["Login", "NewProxy", "Ping", "NewUserConn", "CloseProxy"]'
  ].join('\n')
}

async function findAvailableLocalPort(excludedPorts: ReadonlySet<number>): Promise<number> {
  for (let attempt = 0; attempt < 10; attempt++) {
    const port = await new Promise<number>((resolve, reject) => {
      const server = createTcpServer()
      server.once('error', reject)
      server.listen(0, '127.0.0.1', () => {
        const address = server.address()
        if (!address || typeof address === 'string') {
          server.close()
          reject(new Error('FRP_METRICS_PORT_UNAVAILABLE'))
          return
        }
        server.close((error) => {
          if (error) reject(error)
          else resolve(address.port)
        })
      })
    })
    if (!excludedPorts.has(port)) return port
  }
  throw new Error('FRP_METRICS_PORT_UNAVAILABLE')
}

function sumPrometheusMetric(contents: string, name: string): number {
  let total = 0
  for (const line of contents.split(/\r?\n/)) {
    if (!line || line.startsWith('#')) continue
    const separator = line.search(/\s/)
    if (separator < 0) continue
    const sampleName = line.slice(0, separator).split('{', 1)[0]
    if (sampleName !== name) continue
    const value = Number(line.slice(separator).trim().split(/\s+/, 1)[0])
    if (!Number.isFinite(value)) throw new Error('FRP_METRICS_INVALID')
    total += value
  }
  return total
}

async function readRelayMetrics(run: RelayPluginContext): Promise<RelayMetrics> {
  const authorization = Buffer.from(`${run.metricsUser}:${run.metricsPassword}`).toString('base64')
  const response = await fetch(`http://127.0.0.1:${run.metricsPort}/metrics`, {
    headers: { Authorization: `Basic ${authorization}` },
    signal: AbortSignal.timeout(2500)
  })
  if (!response.ok) throw new Error(`FRP_METRICS_HTTP_${response.status}`)
  const contents = await response.text()
  if (contents.length > 2 * 1024 * 1024) throw new Error('FRP_METRICS_TOO_LARGE')
  return {
    clients: sumPrometheusMetric(contents, 'frp_server_client_counts'),
    proxies: sumPrometheusMetric(contents, 'frp_server_proxy_counts'),
    connections: sumPrometheusMetric(contents, 'frp_server_connection_counts'),
    trafficInBytes: sumPrometheusMetric(contents, 'frp_server_traffic_in'),
    trafficOutBytes: sumPrometheusMetric(contents, 'frp_server_traffic_out'),
    updatedAt: Date.now(),
    error: null
  }
}

async function withConnectionQueue<T>(
  run: RelayPluginContext,
  action: () => Promise<T>
): Promise<T> {
  const control = run.connectionControl
  const previous = control.queue
  let release!: () => void
  control.queue = new Promise<void>((resolve) => {
    release = resolve
  })
  await previous
  try {
    return await action()
  } finally {
    release()
  }
}

function reconcileConnectionReservations(run: RelayPluginContext, connections: number): void {
  const control = run.connectionControl
  const increase = Math.max(0, connections - control.lastObservedConnections)
  if (increase > 0) control.pendingReservations.splice(0, increase)
  control.lastObservedConnections = connections
  const reservationCutoff = Date.now() - 15000
  while (
    control.pendingReservations.length > 0 &&
    control.pendingReservations[0] < reservationCutoff
  ) {
    control.pendingReservations.shift()
  }
}

async function reserveNewConnection(
  run: RelayPluginContext,
  invite: ManagedInvite
): Promise<boolean> {
  return withConnectionQueue(run, async () => {
    const metrics = await readRelayMetrics(run)
    reconcileConnectionReservations(run, metrics.connections)
    if (!invite.active || relayRun?.authToken !== run.authToken || relayRun.status !== 'running') {
      return false
    }
    if (
      metrics.connections + run.connectionControl.pendingReservations.length >=
      run.maxConnections
    ) {
      return false
    }
    run.connectionControl.pendingReservations.push(Date.now())
    return true
  })
}

async function updateRelayMetrics(run: RelayRun): Promise<void> {
  try {
    await withConnectionQueue(run, async () => {
      const metrics = await readRelayMetrics(run)
      run.metrics = metrics
      reconcileConnectionReservations(run, metrics.connections)
    })
  } catch (error) {
    if (run.metrics.error !== 'METRICS_UNAVAILABLE') {
      console.error('Не удалось получить метрики frps', error)
    }
    run.metrics = { ...run.metrics, error: 'METRICS_UNAVAILABLE' }
  }
  if (relayRun === run) publishState()
}

function appendProcessOutput(type: 'relay' | 'client', chunk: Buffer): void {
  const target = type === 'relay' ? relayOutput : clientOutput
  const prefix = type === 'relay' ? 'frps' : 'frpc'
  const lines = chunk.toString('utf8').split(/\r?\n/).filter(Boolean)
  target.push(...lines.map((line) => `${prefix}: ${line}`))
  if (target.length > 30) target.splice(0, target.length - 30)
  publishState()
}

function measureTcpLatency(host: string, port: number): Promise<number | null> {
  return new Promise((resolve) => {
    const startedAt = Date.now()
    const socket = connect({ host, port })
    let finished = false
    const finish = (latency: number | null): void => {
      if (finished) return
      finished = true
      socket.destroy()
      resolve(latency)
    }
    socket.setTimeout(3000)
    socket.once('connect', () => finish(Date.now() - startedAt))
    socket.once('error', () => finish(null))
    socket.once('timeout', () => finish(null))
  })
}

async function updateClientLatency(run: ClientRun): Promise<void> {
  const latency = await measureTcpLatency(run.invite.serverAddress, run.invite.serverPort)
  if (clientRun !== run) return
  run.latencyMs = latency
  run.latencyError = latency === null
  publishState()
}

function isLoopback(address: string | undefined): boolean {
  if (!address) return false
  return address === '127.0.0.1' || address === '::1' || address === '::ffff:127.0.0.1'
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null
}

function invitationToken(content: unknown): string | null {
  const body = asRecord(content)
  const user = asRecord(body?.user)
  const metas = asRecord(user?.metas) ?? asRecord(body?.metas)
  const token = metas?.[TOKEN_META]
  return typeof token === 'string' && /^[a-f0-9]{64}$/.test(token) ? token : null
}

async function handlePluginOperation(
  run: RelayPluginContext,
  op: string,
  content: unknown
): Promise<Record<string, unknown>> {
  const body = asRecord(content)
  if (op === 'CloseProxy' && typeof body?.proxy_name === 'string') {
    const token = invitationToken(content)
    const ownerTokenHash = run.proxyOwners.get(body.proxy_name)
    if (!ownerTokenHash) return { reject: false, unchange: true }
    if (token && ownerTokenHash === sha256(token)) {
      run.proxyOwners.delete(body.proxy_name)
      run.proxyProtocols.delete(body.proxy_name)
      return { reject: false, unchange: true }
    }
    return { reject: true, reject_reason: 'Proxy is not owned by invitation', unchange: true }
  }

  const token = invitationToken(content)
  const invite = token ? run.invites.get(sha256(token)) : undefined
  if (!token || !invite?.active) {
    return { reject: true, reject_reason: 'Invitation is invalid or revoked', unchange: true }
  }

  if (op === 'NewProxy') {
    const proxyType = body?.proxy_type
    const remotePort = body?.remote_port
    const protocol = proxyType === 'tcp' || proxyType === 'udp' ? proxyType : null
    const protocolAllowed =
      invite.protocol === 'both' ? protocol !== null : proxyType === invite.protocol
    if (!protocol || !protocolAllowed || remotePort !== invite.remotePort) {
      return { reject: true, reject_reason: 'Proxy is not allowed by invitation', unchange: true }
    }
    const proxyName = typeof body?.proxy_name === 'string' ? body.proxy_name : ''
    if (!proxyName) {
      return { reject: true, reject_reason: 'Proxy name is required', unchange: true }
    }
    const tokenHash = sha256(token)
    const currentOwner = run.proxyOwners.get(proxyName)
    const currentProtocol = run.proxyProtocols.get(proxyName)
    const isExistingProxy = currentOwner === tokenHash && currentProtocol === protocol
    if (currentOwner && !isExistingProxy) {
      return { reject: true, reject_reason: 'Proxy name is already in use', unchange: true }
    }
    const ownedProxies = [...run.proxyOwners].filter(([, owner]) => owner === tokenHash)
    const protocolAlreadyUsed = ownedProxies.some(
      ([name]) => run.proxyProtocols.get(name) === protocol
    )
    if (
      !isExistingProxy &&
      (ownedProxies.length >= (invite.protocol === 'both' ? 2 : 1) || protocolAlreadyUsed)
    ) {
      return { reject: true, reject_reason: 'Invitation proxy limit reached', unchange: true }
    }
    run.proxyOwners.set(proxyName, tokenHash)
    run.proxyProtocols.set(proxyName, protocol)
    return {
      reject: false,
      unchange: false,
      content: {
        ...body,
        bandwidth_limit: `${run.bandwidthLimitMBps}MB`,
        bandwidth_limit_mode: 'server'
      }
    }
  }

  if (op === 'NewUserConn') {
    const proxyName = body?.proxy_name
    if (typeof proxyName !== 'string' || run.proxyOwners.get(proxyName) !== sha256(token)) {
      return { reject: true, reject_reason: 'Proxy is not active', unchange: true }
    }
    if (!(await reserveNewConnection(run, invite))) {
      return { reject: true, reject_reason: 'Concurrent connection limit reached', unchange: true }
    }
  }

  return { reject: false, unchange: true }
}

function createPluginServer(run: RelayPluginContext): Promise<Server> {
  return new Promise((resolve, reject) => {
    const server = createServer((request, response) => {
      if (!isLoopback(request.socket.remoteAddress)) {
        response.writeHead(403).end()
        return
      }
      if (request.method !== 'POST' || request.url?.split('?')[0] !== '/') {
        response.writeHead(404).end()
        return
      }

      const chunks: Buffer[] = []
      let total = 0
      let tooLarge = false
      request.on('data', (chunk: Buffer) => {
        total += chunk.length
        if (total > MAX_PLUGIN_BODY_BYTES) {
          tooLarge = true
          return
        }
        chunks.push(chunk)
      })
      request.on('end', () => {
        if (tooLarge) {
          response.writeHead(413).end()
          return
        }
        let payload: Record<string, unknown> | null
        try {
          payload = asRecord(JSON.parse(Buffer.concat(chunks).toString('utf8')))
        } catch {
          response.writeHead(400).end()
          return
        }
        if (!payload || typeof payload.op !== 'string') {
          response.writeHead(400).end()
          return
        }
        void handlePluginOperation(run, payload.op, payload.content)
          .then((result) => {
            response
              .writeHead(200, { 'Content-Type': 'application/json' })
              .end(JSON.stringify(result))
          })
          .catch((error) => {
            console.error('Не удалось обработать запрос плагина frps', error)
            response.writeHead(503).end()
          })
      })
    })
    server.once('error', reject)
    server.listen(0, '127.0.0.1', () => {
      server.removeListener('error', reject)
      resolve(server)
    })
  })
}

function serverPort(server: Server): number {
  const address = server.address()
  if (!address || typeof address === 'string') throw new Error('FRP_PLUGIN_PORT_UNAVAILABLE')
  return address.port
}

function createExitPromise(child: ChildProcessWithoutNullStreams): {
  promise: Promise<void>
  resolve: () => void
} {
  let resolve!: () => void
  const promise = new Promise<void>((done) => {
    resolve = done
  })
  child.once('exit', () => resolve())
  child.once('error', () => resolve())
  return { promise, resolve }
}

async function waitForPort(child: ChildProcessWithoutNullStreams, port: number): Promise<void> {
  const deadline = Date.now() + 10000
  while (Date.now() < deadline) {
    if (child.exitCode !== null || child.signalCode !== null) throw new Error('FRP_PROCESS_EXITED')
    const connected = await new Promise<boolean>((resolve, reject) => {
      const onError = (error: Error): void => {
        child.removeListener('exit', onExit)
        reject(new Error('FRP_PROCESS_SPAWN_FAILED', { cause: error }))
      }
      const onExit = (): void => {
        child.removeListener('error', onError)
        reject(new Error('FRP_PROCESS_EXITED'))
      }
      child.once('error', onError)
      child.once('exit', onExit)
      const socket = connect({ host: '127.0.0.1', port })
      socket.setTimeout(500)
      socket.once('connect', () => {
        child.removeListener('error', onError)
        child.removeListener('exit', onExit)
        socket.destroy()
        resolve(true)
      })
      socket.once('error', () => {
        child.removeListener('error', onError)
        child.removeListener('exit', onExit)
        resolve(false)
      })
      socket.once('timeout', () => {
        child.removeListener('error', onError)
        child.removeListener('exit', onExit)
        socket.destroy()
        resolve(false)
      })
    })
    if (connected) return
    await new Promise((resolve) => setTimeout(resolve, 200))
  }
  throw new Error('FRP_START_TIMEOUT')
}

function tempConfigDirectory(): string {
  const directory = mkdtempSync(join(app.getPath('temp'), 'lodegate-frp-'))
  if (process.platform !== 'win32') chmodSync(directory, 0o700)
  return directory
}

function writePrivateConfig(directory: string, fileName: string, content: string): string {
  const path = join(directory, fileName)
  writeFileSync(path, content, { encoding: 'utf8', mode: 0o600, flag: 'wx' })
  return path
}

function onChildExit(
  run: RelayRun | ClientRun,
  type: 'relay' | 'client',
  code: number | null
): void {
  if (type === 'relay' && relayRun === run) {
    relayRun = null
    relayError = run.status === 'stopping' ? null : code === 0 ? null : 'FRPS_EXITED'
    if (run.metricsTimer) clearInterval(run.metricsTimer)
    if (run.pluginServer.listening) run.pluginServer.close()
    rmSync(run.tempDirectory, { recursive: true, force: true })
  } else if (type === 'client' && clientRun === run) {
    clientRun = null
    clientError = run.status === 'stopping' ? null : code === 0 ? null : 'FRPC_EXITED'
    if (run.latencyTimer) clearInterval(run.latencyTimer)
    rmSync(run.tempDirectory, { recursive: true, force: true })
  }
  run.resolveExit()
  publishState()
}

async function startRelay(optionsValue: unknown): Promise<RelayState> {
  if (relayRun || relayStartPending) throw new Error('RELAY_ALREADY_RUNNING')
  relayStartPending = true
  try {
    return await startRelayInternal(optionsValue)
  } finally {
    relayStartPending = false
  }
}

async function startRelayInternal(optionsValue: unknown): Promise<RelayState> {
  if (relayRun) throw new Error('RELAY_ALREADY_RUNNING')
  relayError = null
  relayOutput.length = 0
  const options = validateRelayOptions(optionsValue)
  const binaries = await ensureFrpBinaries()
  const excludedMetricsPorts = new Set<number>([options.bindPort])
  for (let port = options.portStart; port <= options.portEnd; port++) {
    excludedMetricsPorts.add(port)
  }
  const run = {
    authToken: randomBytes(32).toString('hex'),
    metricsPort: await findAvailableLocalPort(excludedMetricsPorts),
    metricsUser: randomBytes(16).toString('hex'),
    metricsPassword: randomBytes(32).toString('hex'),
    metricsTimer: null,
    metrics: { ...EMPTY_RELAY_METRICS },
    ...options,
    invites: new Map<string, ManagedInvite>(),
    pendingInvitePorts: new Set<number>(),
    proxyOwners: new Map<string, string>(),
    proxyProtocols: new Map<string, 'tcp' | 'udp'>(),
    connectionControl: {
      pendingReservations: [],
      queue: Promise.resolve(),
      lastObservedConnections: 0
    },
    status: 'starting' as const
  }
  const pluginServer = await createPluginServer(run)
  const tempDirectory = tempConfigDirectory()
  let child: ChildProcessWithoutNullStreams | null = null
  try {
    const configPath = writePrivateConfig(
      tempDirectory,
      'frps.toml',
      frpsConfig(run, serverPort(pluginServer))
    )
    child = spawn(binaries.frps, ['-c', configPath], {
      cwd: tempDirectory,
      stdio: 'pipe',
      windowsHide: true
    })
    const exit = createExitPromise(child)
    const activeRun: RelayRun = {
      ...run,
      child,
      pluginServer,
      tempDirectory,
      status: 'starting',
      exitPromise: exit.promise,
      resolveExit: exit.resolve
    }
    relayRun = activeRun
    child.once('exit', (code) => onChildExit(activeRun, 'relay', code))
    child.stdout.on('data', (chunk: Buffer) => appendProcessOutput('relay', chunk))
    child.stderr.on('data', (chunk: Buffer) => appendProcessOutput('relay', chunk))
    child.once('error', (error) => appendProcessOutput('relay', Buffer.from(error.message)))
    await waitForPort(child, options.bindPort)
    if (relayRun !== activeRun) throw new Error('FRP_PROCESS_EXITED')
    activeRun.status = 'running'
    activeRun.metricsTimer = setInterval(() => void updateRelayMetrics(activeRun), 3000)
    void updateRelayMetrics(activeRun)
    publishState()
    return publicRelayState()
  } catch (error) {
    if (child && relayRun?.child === child) {
      await stopProcess(relayRun)
    } else if (child && child.exitCode === null) {
      child.kill()
    }
    if (relayRun?.child === child) relayRun = null
    await new Promise<void>((resolve) => {
      if (!pluginServer.listening) return resolve()
      pluginServer.close(() => resolve())
    })
    rmSync(tempDirectory, { recursive: true, force: true })
    relayError = 'FRPS_START_FAILED'
    publishState()
    console.error('Не удалось запустить frps', error)
    throw error instanceof Error && error.message.startsWith('FRP_')
      ? error
      : new Error('FRPS_START_FAILED', { cause: error })
  }
}

function validateHost(value: unknown, invalidCode = 'INVALID_RELAY_HOST'): string {
  if (typeof value !== 'string') throw new Error(invalidCode)
  const host = value.trim().replace(/^\[|\]$/g, '')
  if (
    host.length < 1 ||
    host.length > 253 ||
    /[\s/:?#@]/.test(host) ||
    (isIP(host) === 0 &&
      !host
        .split('.')
        .every((label) => /^[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?$/.test(label)))
  ) {
    throw new Error(invalidCode)
  }
  return host
}

function nextAvailablePort(run: RelayRun): number {
  const usedPorts = new Set(
    [...run.invites.values()].filter((invite) => invite.active).map((invite) => invite.remotePort)
  )
  for (const port of run.pendingInvitePorts) usedPorts.add(port)
  for (let port = run.portStart; port <= run.portEnd; port++) {
    if (!usedPorts.has(port)) return port
  }
  throw new Error('RELAY_PORTS_EXHAUSTED')
}

async function createInvite(
  hostValue: unknown,
  publicAddressValue: unknown,
  protocolValue: unknown
): Promise<PublicInvite | null> {
  const run = relayRun
  if (!run || run.status !== 'running') throw new Error('RELAY_NOT_RUNNING')
  const host = validateHost(hostValue)
  const publicAddress = validateHost(publicAddressValue, 'INVALID_PUBLIC_HOST')
  await verifyPublicEndpoint(publicAddress)
  if (protocolValue !== 'tcp' && protocolValue !== 'udp' && protocolValue !== 'both') {
    throw new Error('INVALID_INVITE_PROTOCOL')
  }
  const activeCount = [...run.invites.values()].filter((invite) => invite.active).length
  if (activeCount + run.pendingInvitePorts.size >= run.maxInvites) {
    throw new Error('RELAY_INVITE_LIMIT_REACHED')
  }
  const remotePort = nextAvailablePort(run)
  run.pendingInvitePorts.add(remotePort)
  const id = randomUUID()
  const inviteToken = randomBytes(32).toString('hex')
  const invite: RelayInvite = {
    format: 'lodegate.frp-invite',
    version: protocolValue === 'both' ? 2 : 1,
    id,
    serverAddress: host,
    publicAddress,
    serverPort: run.bindPort,
    authToken: run.authToken,
    inviteToken,
    protocol: protocolValue,
    remotePort,
    bandwidthLimitMBps: run.bandwidthLimitMBps
  }

  try {
    const parent = BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0]
    const options: SaveDialogOptions = {
      title: 'Save Lodegate invite',
      defaultPath: join(app.getPath('downloads'), `lodegate-invite-${remotePort}.lodegate-invite`),
      filters: [{ name: 'Lodegate invite', extensions: ['lodegate-invite'] }]
    }
    const result = parent
      ? await dialog.showSaveDialog(parent, options)
      : await dialog.showSaveDialog(options)
    if (result.canceled || !result.filePath) return null
    if (relayRun !== run || run.status !== 'running') throw new Error('RELAY_NOT_RUNNING')

    const temporary = `${result.filePath}.${randomUUID()}.tmp`
    try {
      writeFileSync(temporary, JSON.stringify(invite, null, 2), {
        encoding: 'utf8',
        mode: 0o600,
        flag: 'wx'
      })
      renameSync(temporary, result.filePath)
    } catch (error) {
      rmSync(temporary, { force: true })
      throw error
    }
    const publicInvite: ManagedInvite = {
      id,
      serverAddress: host,
      publicAddress,
      tokenHash: sha256(inviteToken),
      protocol: invite.protocol,
      remotePort,
      createdAt: Date.now(),
      active: true
    }
    run.invites.set(publicInvite.tokenHash, publicInvite)
    publishState()
    return {
      id: publicInvite.id,
      serverAddress: publicInvite.serverAddress,
      publicAddress: publicInvite.publicAddress,
      protocol: publicInvite.protocol,
      remotePort: publicInvite.remotePort,
      createdAt: publicInvite.createdAt,
      active: true
    }
  } finally {
    run.pendingInvitePorts.delete(remotePort)
  }
}

function revokeInvite(idValue: unknown): RelayState {
  if (typeof idValue !== 'string' || !/^[0-9a-f-]{36}$/i.test(idValue)) {
    throw new Error('INVALID_INVITE_ID')
  }
  const run = relayRun
  if (!run) throw new Error('RELAY_NOT_RUNNING')
  const invite = [...run.invites.values()].find((item) => item.id === idValue)
  if (!invite || !invite.active) throw new Error('INVITE_NOT_FOUND')
  invite.active = false
  const revokedTokenHash = invite.tokenHash
  for (const [proxyName, tokenHash] of run.proxyOwners) {
    if (tokenHash === revokedTokenHash) {
      run.proxyOwners.delete(proxyName)
      run.proxyProtocols.delete(proxyName)
    }
  }
  publishState()
  return publicRelayState()
}

async function stopProcess<T extends RelayRun | ClientRun>(run: T): Promise<void> {
  if (run.status === 'stopping') return run.exitPromise
  run.status = 'stopping'
  publishState()
  if (run.child.exitCode === null && run.child.signalCode === null) {
    run.child.kill()
    const exited = await Promise.race([
      run.exitPromise.then(() => true),
      new Promise<boolean>((resolve) => setTimeout(() => resolve(false), 3000))
    ])
    if (!exited && run.child.exitCode === null) run.child.kill('SIGKILL')
  }
  await run.exitPromise
}

async function stopRelay(): Promise<RelayState> {
  if (relayRun) await stopProcess(relayRun)
  relayError = null
  return publicRelayState()
}

function validateInvite(value: unknown): RelayInvite {
  const data = asRecord(value)
  if (
    !data ||
    data.format !== 'lodegate.frp-invite' ||
    (data.version !== 1 && data.version !== 2) ||
    typeof data.id !== 'string' ||
    !/^[0-9a-f-]{36}$/i.test(data.id) ||
    typeof data.authToken !== 'string' ||
    !/^[a-f0-9]{64}$/.test(data.authToken) ||
    typeof data.inviteToken !== 'string' ||
    !/^[a-f0-9]{64}$/.test(data.inviteToken)
  ) {
    throw new Error('INVITE_INVALID')
  }
  const serverAddress = validateHost(data.serverAddress, 'INVITE_INVALID')
  const publicAddress =
    data.publicAddress === undefined
      ? undefined
      : validateHost(data.publicAddress, 'INVITE_INVALID')
  if (
    typeof data.serverPort !== 'number' ||
    !Number.isInteger(data.serverPort) ||
    data.serverPort < 1024 ||
    data.serverPort > 65535 ||
    typeof data.remotePort !== 'number' ||
    !Number.isInteger(data.remotePort) ||
    data.remotePort < 1024 ||
    data.remotePort > 65535
  ) {
    throw new Error('INVITE_INVALID')
  }
  const serverPort = data.serverPort
  const remotePort = data.remotePort
  const protocol = data.protocol === undefined ? 'tcp' : data.protocol
  if (
    (protocol !== 'tcp' && protocol !== 'udp' && protocol !== 'both') ||
    (protocol === 'both' && data.version !== 2)
  ) {
    throw new Error('INVITE_INVALID')
  }
  if (
    typeof data.bandwidthLimitMBps !== 'number' ||
    !Number.isInteger(data.bandwidthLimitMBps) ||
    data.bandwidthLimitMBps < 1 ||
    data.bandwidthLimitMBps > 100
  ) {
    throw new Error('INVITE_INVALID')
  }
  return {
    format: 'lodegate.frp-invite',
    version: data.version,
    id: data.id,
    serverAddress,
    ...(publicAddress ? { publicAddress } : {}),
    serverPort,
    authToken: data.authToken,
    inviteToken: data.inviteToken,
    protocol,
    remotePort,
    bandwidthLimitMBps: data.bandwidthLimitMBps
  }
}

async function importInvite(): Promise<{
  cancelled: boolean
  serverAddress?: string
  publicAddress?: string
  serverPort?: number
  protocol?: 'tcp' | 'udp' | 'both'
  remotePort?: number
}> {
  if (clientRun) throw new Error('CLIENT_ALREADY_RUNNING')
  const parent = BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0]
  const options: OpenDialogOptions = {
    title: 'Open Lodegate invite',
    properties: ['openFile'],
    filters: [{ name: 'Lodegate invite', extensions: ['lodegate-invite'] }]
  }
  const result = parent
    ? await dialog.showOpenDialog(parent, options)
    : await dialog.showOpenDialog(options)
  if (result.canceled || result.filePaths.length === 0) return { cancelled: true }

  let parsed: unknown
  try {
    if (statSync(result.filePaths[0]).size > MAX_PLUGIN_BODY_BYTES) {
      throw new Error('INVITE_INVALID')
    }
    parsed = JSON.parse(readFileSync(result.filePaths[0], 'utf8'))
  } catch (error) {
    console.error('Не удалось прочитать файл приглашения', error)
    throw new Error('INVITE_INVALID', { cause: error })
  }
  importedInvite = validateInvite(parsed)
  clientError = null
  publishState()
  return {
    cancelled: false,
    serverAddress: importedInvite.serverAddress,
    publicAddress: importedInvite.publicAddress,
    serverPort: importedInvite.serverPort,
    protocol: importedInvite.protocol,
    remotePort: importedInvite.remotePort
  }
}

function clientConfig(
  invite: RelayInvite,
  options: {
    localPort: number
    localUdpPort: number
    localAddress: string
    useEncryption: boolean
    useCompression: boolean
    useProxyProtocol: boolean
  }
): string {
  const config = [
    `serverAddr = ${tomlString(invite.serverAddress)}`,
    `serverPort = ${invite.serverPort}`,
    `user = ${tomlString(invite.id)}`,
    'auth.method = "token"',
    `auth.token = ${tomlString(invite.authToken)}`,
    `metadatas = { ${TOKEN_META} = ${tomlString(invite.inviteToken)} }`,
    'transport.tls.enable = true'
  ]
  const protocols = invite.protocol === 'both' ? ['tcp', 'udp'] : [invite.protocol]
  for (const protocol of protocols) {
    config.push(
      '[[proxies]]',
      `name = ${tomlString(`minecraft-${protocol}`)}`,
      `type = ${tomlString(protocol)}`,
      `localIP = ${tomlString(options.localAddress)}`,
      `localPort = ${protocol === 'udp' && invite.protocol === 'both' ? options.localUdpPort : options.localPort}`,
      `remotePort = ${invite.remotePort}`,
      `transport.useEncryption = ${options.useEncryption}`,
      `transport.useCompression = ${options.useCompression}`,
      ...(options.useProxyProtocol && protocol === 'tcp'
        ? ['transport.proxyProtocolVersion = "v2"']
        : []),
      `transport.bandwidthLimit = "${invite.bandwidthLimitMBps}MB"`,
      'transport.bandwidthLimitMode = "server"'
    )
  }
  return config.join('\n')
}

async function startClient(optionsValue: unknown): Promise<ClientState> {
  if (clientRun || clientStartPending) throw new Error('CLIENT_ALREADY_RUNNING')
  clientStartPending = true
  try {
    return await startClientInternal(optionsValue)
  } finally {
    clientStartPending = false
  }
}

function validateClientOptions(
  value: unknown,
  invite: RelayInvite
): {
  localPort: number
  localUdpPort: number
  localAddress: string
  useEncryption: boolean
  useCompression: boolean
  useProxyProtocol: boolean
  serverId: string | null
  serverName: string | null
} {
  const options = asRecord(value)
  if (!options) throw new Error('INVALID_FRP_PORT')
  const localPort = validatePort(options.localPort)
  const localUdpPort =
    invite.protocol === 'both' ? validatePort(options.localUdpPort ?? localPort) : localPort
  const localAddress = options.localAddress ?? '127.0.0.1'
  if (
    typeof localAddress !== 'string' ||
    isIP(localAddress) === 0 ||
    localAddress === '0.0.0.0' ||
    localAddress === '::'
  ) {
    throw new Error('INVALID_LOCAL_ADDRESS')
  }
  const useEncryption = options.useEncryption ?? false
  const useCompression = options.useCompression ?? false
  const useProxyProtocol = options.useProxyProtocol ?? false
  if (
    typeof useEncryption !== 'boolean' ||
    typeof useCompression !== 'boolean' ||
    typeof useProxyProtocol !== 'boolean'
  ) {
    throw new Error('INVALID_CLIENT_OPTIONS')
  }
  if (useProxyProtocol && invite.protocol === 'udp') {
    throw new Error('PROXY_PROTOCOL_REQUIRES_TCP')
  }
  if (options.serverId === undefined || options.serverId === null || options.serverId === '') {
    if (useProxyProtocol) throw new Error('PROXY_PROTOCOL_REQUIRES_SERVER')
    return {
      localPort,
      localUdpPort,
      localAddress,
      useEncryption,
      useCompression,
      useProxyProtocol,
      serverId: null,
      serverName: null
    }
  }
  if (typeof options.serverId !== 'string') throw new Error('SERVER_NOT_FOUND')
  if (invite.protocol === 'udp') throw new Error('SERVER_BINDING_UDP_UNSUPPORTED')
  if (localAddress !== '127.0.0.1') throw new Error('SERVER_BINDING_ADDRESS_UNSUPPORTED')
  const server = loadServers().find((item) => item.id === options.serverId)
  if (!server) throw new Error('SERVER_NOT_FOUND')
  if (!server.installed) throw new Error('SERVER_NOT_INSTALLED')
  if (!isServerActive(server.id)) throw new Error('SERVER_NOT_RUNNING')

  if (useProxyProtocol && server.core !== 'velocity') {
    throw new Error('PROXY_PROTOCOL_REQUIRES_VELOCITY')
  }
  let configuredPortText: string
  if (server.core === 'velocity') {
    let velocityConfig: string
    try {
      velocityConfig = readFileSync(join(server.dir, 'velocity.toml'), 'utf8')
    } catch (error) {
      console.error(`Не удалось прочитать velocity.toml для ${server.id}`, error)
      throw new Error('SERVER_PROXY_CONFIG_MISSING', { cause: error })
    }
    let section = ''
    let bind: string | null = null
    let haproxyProtocol = false
    for (const rawLine of velocityConfig.split(/\r?\n/)) {
      const line = rawLine.replace(/#.*/, '').trim()
      const sectionMatch = line.match(/^\[([^\]]+)\]$/)
      if (sectionMatch) {
        section = sectionMatch[1]
        continue
      }
      if (!section) {
        const bindEntry = line.match(/^bind\s*=\s*"([^"]+)"$/)
        if (bindEntry) bind = bindEntry[1]
      } else if (section === 'advanced') {
        const proxyEntry = line.match(/^haproxy-protocol\s*=\s*(true|false)$/)
        if (proxyEntry) haproxyProtocol = proxyEntry[1] === 'true'
      }
    }
    if (!bind) throw new Error('SERVER_PORT_INVALID')
    const bindMatch = bind.match(/^(.+):(\d+)$/)
    if (!bindMatch) throw new Error('SERVER_PORT_INVALID')
    configuredPortText = bindMatch[2]
    if (useProxyProtocol && bindMatch[1] !== '127.0.0.1') {
      throw new Error('PROXY_PROTOCOL_REQUIRES_LOOPBACK')
    }
    if (useProxyProtocol && !haproxyProtocol) {
      throw new Error('PROXY_PROTOCOL_NOT_CONFIGURED')
    }
  } else {
    let properties: Record<string, string>
    try {
      properties = readServerPropertyValues(server.id)
    } catch (error) {
      console.error(`Не удалось прочитать server.properties для ${server.id}`, error)
      throw new Error('SERVER_PROPERTIES_NOT_FOUND', { cause: error })
    }
    configuredPortText = properties['server-port'] ?? '25565'
  }
  if (!/^\d+$/.test(configuredPortText)) throw new Error('SERVER_PORT_INVALID')
  const configuredPort = Number(configuredPortText)
  if (configuredPort < 1 || configuredPort > 65535 || configuredPort !== localPort) {
    throw new Error('SERVER_PORT_MISMATCH')
  }
  return {
    localPort,
    localUdpPort,
    localAddress,
    useEncryption,
    useCompression,
    useProxyProtocol,
    serverId: server.id,
    serverName: server.name
  }
}

async function startClientInternal(optionsValue: unknown): Promise<ClientState> {
  if (clientRun) throw new Error('CLIENT_ALREADY_RUNNING')
  clientOutput.length = 0
  const invite = importedInvite
  if (!invite) throw new Error('INVITE_REQUIRED')
  const {
    localPort,
    localUdpPort,
    localAddress,
    useEncryption,
    useCompression,
    useProxyProtocol,
    serverId,
    serverName
  } = validateClientOptions(optionsValue, invite)
  clientError = null
  const binaries = await ensureFrpBinaries()
  const tempDirectory = tempConfigDirectory()
  let child: ChildProcessWithoutNullStreams | null = null
  try {
    const configPath = writePrivateConfig(
      tempDirectory,
      'frpc.toml',
      clientConfig(invite, {
        localPort,
        localUdpPort,
        localAddress,
        useEncryption,
        useCompression,
        useProxyProtocol
      })
    )
    child = spawn(binaries.frpc, ['-c', configPath], {
      cwd: tempDirectory,
      stdio: 'pipe',
      windowsHide: true
    })
    const exit = createExitPromise(child)
    const activeRun: ClientRun = {
      child,
      tempDirectory,
      invite,
      localPort,
      localUdpPort,
      localAddress,
      useEncryption,
      useCompression,
      useProxyProtocol,
      serverId,
      serverName,
      latencyMs: null,
      latencyError: false,
      latencyTimer: null,
      status: 'starting',
      exitPromise: exit.promise,
      resolveExit: exit.resolve
    }
    clientRun = activeRun
    child.once('exit', (code) => onChildExit(activeRun, 'client', code))
    child.stdout.on('data', (chunk: Buffer) => appendProcessOutput('client', chunk))
    child.stderr.on('data', (chunk: Buffer) => appendProcessOutput('client', chunk))
    child.once('error', (error) => appendProcessOutput('client', Buffer.from(error.message)))
    await new Promise<void>((resolve) => setTimeout(resolve, 750))
    if (child.exitCode !== null || clientRun !== activeRun) {
      throw new Error('FRP_PROCESS_EXITED')
    }
    activeRun.status = 'running'
    activeRun.latencyTimer = setInterval(() => void updateClientLatency(activeRun), 10000)
    void updateClientLatency(activeRun)
    publishState()
    return publicClientState()
  } catch (error) {
    if (child && clientRun?.child === child) {
      await stopProcess(clientRun)
    } else if (child && child.exitCode === null) {
      child.kill()
    }
    if (clientRun?.child === child) clientRun = null
    rmSync(tempDirectory, { recursive: true, force: true })
    clientError = 'FRPC_START_FAILED'
    publishState()
    console.error('Не удалось запустить frpc', error)
    throw error instanceof Error && error.message.startsWith('FRP_')
      ? error
      : new Error('FRPC_START_FAILED', { cause: error })
  }
}

async function stopClient(): Promise<ClientState> {
  if (clientRun) await stopProcess(clientRun)
  clientError = null
  publishState()
  return publicClientState()
}

function validateLogText(value: unknown): string {
  if (typeof value !== 'string' || Buffer.byteLength(value, 'utf8') > MAX_EXPORTED_LOG_BYTES) {
    throw new Error('INVALID_LOG_CONTENT')
  }
  return value
}

function copyText(value: unknown): boolean {
  const content = validateLogText(value)
  try {
    clipboard.writeText(content)
    return true
  } catch (error) {
    throw new Error('LOG_COPY_FAILED', { cause: error })
  }
}

async function saveLogs(value: unknown): Promise<{ cancelled: boolean; path?: string }> {
  const content = validateLogText(value)
  const parent = BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0]
  const options: SaveDialogOptions = {
    title: 'Save Lodegate tunnel logs',
    defaultPath: join(app.getPath('downloads'), 'lodegate-tunnels.log'),
    filters: [{ name: 'Log files', extensions: ['log', 'txt'] }]
  }
  const result = parent
    ? await dialog.showSaveDialog(parent, options)
    : await dialog.showSaveDialog(options)
  if (result.canceled || !result.filePath) return { cancelled: true }
  try {
    writeFileSync(result.filePath, content, { encoding: 'utf8', mode: 0o600 })
  } catch (error) {
    throw new Error('LOG_EXPORT_FAILED', { cause: error })
  }
  return { cancelled: false, path: result.filePath }
}

export async function cleanupFrpProcesses(): Promise<void> {
  await Promise.all([
    relayRun ? stopProcess(relayRun) : Promise.resolve(),
    clientRun ? stopProcess(clientRun) : Promise.resolve()
  ])
}

export function registerFrpIpc(): void {
  ipcMain.handle('tunnels:frpState', () => ({
    relay: publicRelayState(),
    client: publicClientState()
  }))
  ipcMain.handle('tunnels:relayStart', (_event, options: unknown) => startRelay(options))
  ipcMain.handle('tunnels:relayStop', () => stopRelay())
  ipcMain.handle(
    'tunnels:inviteCreate',
    (_event, host: unknown, publicAddress: unknown, protocol: unknown) =>
      createInvite(host, publicAddress, protocol)
  )
  ipcMain.handle('tunnels:inviteRevoke', (_event, id: unknown) => revokeInvite(id))
  ipcMain.handle('tunnels:inviteImport', () => importInvite())
  ipcMain.handle('tunnels:clientStart', (_event, options: unknown) => startClient(options))
  ipcMain.handle('tunnels:clientStop', () => stopClient())
  ipcMain.handle('tunnels:copyText', (_event, value: unknown) => copyText(value))
  ipcMain.handle('tunnels:saveLogs', (_event, value: unknown) => saveLogs(value))
}
