import { useEffect, useState } from 'react'
import type { ReactElement } from 'react'
import { useI18n } from '../i18n/I18nProvider'

const errorKeys: Record<string, string> = {
  INVALID_PORT: 'tunnels.errors.invalidPort',
  INVALID_FRP_PORT: 'tunnels.errors.invalidFrpPort',
  CONSENT_REQUIRED: 'tunnels.errors.consentRequired',
  EXTERNAL_IP_FAILED: 'tunnels.errors.externalIpFailed',
  PORT_CHECK_FAILED: 'tunnels.errors.portCheckFailed',
  PORT_ALREADY_MAPPED: 'tunnels.errors.portAlreadyMapped',
  PORT_MAPPING_NOT_FOUND: 'tunnels.errors.mappingNotFound',
  UPNP_GATEWAY_NOT_FOUND: 'tunnels.errors.gatewayNotFound',
  UPNP_MAPPING_FAILED: 'tunnels.errors.mappingFailed',
  UPNP_CLEANUP_FAILED: 'tunnels.errors.cleanupFailed',
  TUNNELS_SHUTTING_DOWN: 'tunnels.errors.shuttingDown',
  STATE_FAILED: 'tunnels.errors.stateFailed',
  FRP_PLATFORM_UNSUPPORTED: 'tunnels.errors.frpPlatformUnsupported',
  FRP_DOWNLOAD_FAILED: 'tunnels.errors.frpDownloadFailed',
  FRP_CHECKSUM_MISMATCH: 'tunnels.errors.frpChecksumMismatch',
  FRP_ARCHIVE_TOO_LARGE: 'tunnels.errors.frpDownloadFailed',
  FRP_ARCHIVE_MISSING_BINARIES: 'tunnels.errors.frpDownloadFailed',
  FRP_PLUGIN_PORT_UNAVAILABLE: 'tunnels.errors.frpStartFailed',
  FRP_METRICS_PORT_UNAVAILABLE: 'tunnels.errors.frpStartFailed',
  FRP_START_TIMEOUT: 'tunnels.errors.frpStartFailed',
  FRP_PROCESS_EXITED: 'tunnels.errors.frpStartFailed',
  FRP_PROCESS_SPAWN_FAILED: 'tunnels.errors.frpStartFailed',
  FRPS_START_FAILED: 'tunnels.errors.frpStartFailed',
  FRPS_EXITED: 'tunnels.errors.frpExited',
  FRPC_START_FAILED: 'tunnels.errors.frpStartFailed',
  FRPC_EXITED: 'tunnels.errors.frpExited',
  RELAY_ALREADY_RUNNING: 'tunnels.errors.relayAlreadyRunning',
  RELAY_NOT_RUNNING: 'tunnels.errors.relayNotRunning',
  RELAY_PORTS_EXHAUSTED: 'tunnels.errors.relayPortsExhausted',
  RELAY_INVITE_LIMIT_REACHED: 'tunnels.errors.relayInviteLimit',
  INVALID_CONNECTION_LIMIT: 'tunnels.errors.invalidConnectionLimit',
  INVALID_RELAY_OPTIONS: 'tunnels.errors.invalidRelayOptions',
  INVALID_PORT_RANGE: 'tunnels.errors.invalidPortRange',
  INVALID_INVITE_LIMIT: 'tunnels.errors.invalidInviteLimit',
  INVALID_BANDWIDTH_LIMIT: 'tunnels.errors.invalidBandwidthLimit',
  INVALID_RELAY_HOST: 'tunnels.errors.invalidRelayHost',
  INVALID_PUBLIC_HOST: 'tunnels.errors.invalidPublicHost',
  PUBLIC_HOST_DOMAIN_REQUIRED: 'tunnels.errors.publicHostDomainRequired',
  PUBLIC_HOST_DNS_FAILED: 'tunnels.errors.publicHostDnsFailed',
  PUBLIC_HOST_NOT_RELAY: 'tunnels.errors.publicHostNotRelay',
  LOCAL_IP_FAILED: 'tunnels.errors.localIpFailed',
  LOCAL_IP_NOT_FOUND: 'tunnels.errors.localIpNotFound',
  INVALID_LOG_CONTENT: 'tunnels.errors.invalidLogContent',
  LOG_COPY_FAILED: 'tunnels.errors.logCopyFailed',
  LOG_EXPORT_FAILED: 'tunnels.errors.logExportFailed',
  INVALID_INVITE_ID: 'tunnels.errors.inviteNotFound',
  INVITE_NOT_FOUND: 'tunnels.errors.inviteNotFound',
  INVITE_INVALID: 'tunnels.errors.inviteInvalid',
  INVITE_REQUIRED: 'tunnels.errors.inviteRequired',
  CLIENT_ALREADY_RUNNING: 'tunnels.errors.clientAlreadyRunning',
  INVALID_INVITE_PROTOCOL: 'tunnels.errors.invalidInviteProtocol',
  INVALID_LOCAL_ADDRESS: 'tunnels.errors.invalidLocalAddress',
  INVALID_CLIENT_OPTIONS: 'tunnels.errors.invalidClientOptions',
  SERVER_NOT_FOUND: 'tunnels.errors.serverNotFound',
  SERVER_NOT_INSTALLED: 'tunnels.errors.serverNotInstalled',
  SERVER_NOT_RUNNING: 'tunnels.errors.serverNotRunning',
  SERVER_PROPERTIES_NOT_FOUND: 'tunnels.errors.serverPropertiesNotFound',
  SERVER_PORT_INVALID: 'tunnels.errors.serverPortInvalid',
  SERVER_PORT_MISMATCH: 'tunnels.errors.serverPortMismatch',
  SERVER_BINDING_UDP_UNSUPPORTED: 'tunnels.errors.serverBindingUdpUnsupported',
  SERVER_BINDING_ADDRESS_UNSUPPORTED: 'tunnels.errors.serverBindingAddressUnsupported',
  PROXY_PROTOCOL_REQUIRES_TCP: 'tunnels.errors.proxyProtocolRequiresTcp',
  PROXY_PROTOCOL_REQUIRES_SERVER: 'tunnels.errors.proxyProtocolRequiresServer',
  PROXY_PROTOCOL_REQUIRES_VELOCITY: 'tunnels.errors.proxyProtocolRequiresVelocity',
  PROXY_PROTOCOL_REQUIRES_LOOPBACK: 'tunnels.errors.proxyProtocolRequiresLoopback',
  PROXY_PROTOCOL_NOT_CONFIGURED: 'tunnels.errors.proxyProtocolNotConfigured',
  SERVER_PROXY_CONFIG_MISSING: 'tunnels.errors.serverProxyConfigMissing',
  GEYSER_SERVER_REQUIRED: 'tunnels.errors.geyserServerRequired',
  GEYSER_UNSUPPORTED_CORE: 'tunnels.errors.geyserUnsupportedCore',
  GEYSER_UNSUPPORTED_PLATFORM: 'tunnels.errors.geyserUnsupportedPlatform',
  GEYSER_ALREADY_INSTALLED: 'tunnels.errors.geyserAlreadyInstalled',
  GEYSER_DOWNLOAD_FAILED: 'tunnels.errors.geyserDownloadFailed',
  GEYSER_VIAVERSION_UNAVAILABLE: 'tunnels.errors.geyserViaVersionUnavailable',
  GEYSER_UNSAFE_PLUGIN_DIRECTORY: 'tunnels.errors.geyserUnsafePluginDirectory',
  GEYSER_CONFIG_NOT_FOUND: 'tunnels.errors.geyserConfigNotFound',
  GEYSER_CONFIG_UNSUPPORTED: 'tunnels.errors.geyserConfigUnsupported',
  GEYSER_FLOODGATE_REQUIRED: 'tunnels.errors.geyserFloodgateRequired',
  INVALID_GEYSER_PORT: 'tunnels.errors.invalidGeyserPort',
  INVALID_GEYSER_AUTH_MODE: 'tunnels.errors.invalidGeyserAuthMode'
}

function formatEndpoint(host: string, port: number): string {
  return host.includes(':') ? `[${host}]:${port}` : `${host}:${port}`
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  const units = ['KB', 'MB', 'GB', 'TB']
  let value = bytes
  let unitIndex = -1
  do {
    value /= 1024
    unitIndex += 1
  } while (value >= 1024 && unitIndex < units.length - 1)
  return `${value.toLocaleString(undefined, { maximumFractionDigits: 1 })} ${units[unitIndex]}`
}

export function TunnelsPage(): ReactElement {
  const { t } = useI18n()
  const [activeSection, setActiveSection] = useState<'direct' | 'relay' | 'connect' | 'bedrock'>(
    'direct'
  )
  const [port, setPort] = useState('25565')
  const [externalIp, setExternalIp] = useState<string | null>(null)
  const [mappings, setMappings] = useState<TunnelPortMapping[]>([])
  const [checkResult, setCheckResult] = useState<{
    ip: string
    online: boolean
    port: number
  } | null>(null)
  const [probeConsent, setProbeConsent] = useState(false)
  const [busy, setBusy] = useState<string | number | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [relay, setRelay] = useState<TunnelRelayState>({
    status: 'stopped',
    error: null,
    bindPort: null,
    portStart: null,
    portEnd: null,
    maxInvites: null,
    maxConnections: null,
    bandwidthLimitMBps: null,
    metrics: {
      clients: 0,
      proxies: 0,
      connections: 0,
      trafficInBytes: 0,
      trafficOutBytes: 0,
      updatedAt: null,
      error: null
    },
    output: [],
    invites: []
  })
  const [client, setClient] = useState<TunnelClientState>({
    status: 'stopped',
    error: null,
    serverAddress: null,
    publicAddress: null,
    serverPort: null,
    protocol: null,
    remotePort: null,
    localPort: null,
    localAddress: null,
    useEncryption: false,
    useCompression: false,
    useProxyProtocol: false,
    localUdpPort: null,
    serverId: null,
    serverName: null,
    latencyMs: null,
    latencyError: false,
    output: []
  })
  const [relayOptions, setRelayOptions] = useState({
    bindPort: '7000',
    portStart: '25000',
    portEnd: '25100',
    maxInvites: '10',
    maxConnections: '100',
    bandwidthLimitMBps: '5'
  })
  const [relayHost, setRelayHost] = useState('')
  const [localIpStatus, setLocalIpStatus] = useState<
    'loading' | 'detected' | 'not-found' | 'error'
  >('loading')
  const [publicHost, setPublicHost] = useState('')
  const [inviteProtocol, setInviteProtocol] = useState<'tcp' | 'udp' | 'both'>('tcp')
  const [clientLocalPort, setClientLocalPort] = useState('25565')
  const [servers, setServers] = useState<ServerConfig[]>([])
  const [selectedServerId, setSelectedServerId] = useState('')
  const [advancedClient, setAdvancedClient] = useState(false)
  const [clientLocalAddress, setClientLocalAddress] = useState('127.0.0.1')
  const [clientEncryption, setClientEncryption] = useState(false)
  const [clientCompression, setClientCompression] = useState(false)
  const [clientProxyProtocol, setClientProxyProtocol] = useState(false)
  const [bedrockServerId, setBedrockServerId] = useState('')
  const [bedrockPort, setBedrockPort] = useState('19132')
  const [bedrockAuthMode, setBedrockAuthMode] = useState<'online' | 'floodgate'>('floodgate')
  const [bedrockMessage, setBedrockMessage] = useState('')
  const [logNotice, setLogNotice] = useState<string | null>(null)

  useEffect(() => {
    let active = true
    window.api.servers
      .list()
      .then((items) => {
        if (active) {
          setServers(items.filter((server) => server.installed))
        }
      })
      .catch(() => {
        if (active) setError('STATE_FAILED')
      })
    window.api.tunnels
      .localIp()
      .then((ip) => {
        if (!active) return
        if (ip) {
          setRelayHost((current) => (current.trim() ? current : ip))
          setLocalIpStatus('detected')
        } else {
          setLocalIpStatus('not-found')
        }
      })
      .catch(() => {
        if (active) {
          setLocalIpStatus('error')
          setError('LOCAL_IP_FAILED')
        }
      })
    window.api.tunnels
      .state()
      .then((state) => {
        if (active) setMappings(state)
      })
      .catch(() => {
        if (active) setError('STATE_FAILED')
      })
    window.api.tunnels
      .frpState()
      .then((state) => {
        if (active) {
          setRelay(state.relay)
          setClient(state.client)
          if (state.client.status === 'running' || state.client.serverAddress) {
            setActiveSection('connect')
          } else if (state.relay.status === 'running') setActiveSection('relay')
          if (state.relay.error) setError(state.relay.error)
          else if (state.client.error) setError(state.client.error)
        }
      })
      .catch(() => {
        if (active) setError('STATE_FAILED')
      })
    const unsubscribe = window.api.tunnels.onFrpState((state) => {
      if (active) {
        setRelay(state.relay)
        setClient(state.client)
        if (state.relay.error) setError(state.relay.error)
        else if (state.client.error) setError(state.client.error)
      }
    })
    return () => {
      active = false
      unsubscribe()
    }
  }, [])

  function errorCode(reason: unknown): string {
    const code = reason instanceof Error ? reason.message : 'UNKNOWN'
    return code.startsWith('FRP_DOWNLOAD_FAILED_') ? 'FRP_DOWNLOAD_FAILED' : code
  }

  function selectedPort(): number | null {
    if (!/^\d+$/.test(port)) return null
    const value = Number(port)
    return Number.isInteger(value) && value >= 1 && value <= 65535 ? value : null
  }

  async function loadExternalIp(): Promise<void> {
    setBusy('ip')
    setError(null)
    try {
      const ip = await window.api.tunnels.externalIp()
      setExternalIp(ip)
      setPublicHost(ip)
    } catch (reason) {
      setError(errorCode(reason))
    } finally {
      setBusy(null)
    }
  }

  async function loadLocalIp(): Promise<void> {
    setBusy('local-ip')
    setError(null)
    try {
      const ip = await window.api.tunnels.localIp()
      if (!ip) {
        setLocalIpStatus('not-found')
        setError('LOCAL_IP_NOT_FOUND')
        return
      }
      setRelayHost(ip)
      setLocalIpStatus('detected')
    } catch (reason) {
      setLocalIpStatus('error')
      setError(errorCode(reason) === 'UNKNOWN' ? 'LOCAL_IP_FAILED' : errorCode(reason))
    } finally {
      setBusy(null)
    }
  }

  async function checkPort(): Promise<void> {
    const localPort = selectedPort()
    if (localPort === null) {
      setError(t('tunnels.errors.invalidPort'))
      return
    }

    const mapping = mappings.find((item) => item.internalPort === localPort)
    const externalPort = mapping?.externalPort ?? localPort
    setBusy('check')
    setError(null)
    try {
      const result = await window.api.tunnels.checkPort(externalPort, true)
      setExternalIp(result.ip)
      setPublicHost(result.ip)
      setCheckResult({ ...result, port: externalPort })
    } catch (reason) {
      setError(errorCode(reason))
    } finally {
      setBusy(null)
    }
  }

  async function mapPort(): Promise<void> {
    const localPort = selectedPort()
    if (localPort === null) {
      setError(t('tunnels.errors.invalidPort'))
      return
    }
    if (!window.confirm(t('tunnels.upnpConfirm'))) return

    setBusy('map')
    setError(null)
    try {
      const mapping = await window.api.tunnels.mapPort(localPort, true)
      setMappings((current) => [
        ...current.filter((item) => item.internalPort !== localPort),
        mapping
      ])
    } catch (reason) {
      setError(errorCode(reason))
    } finally {
      setBusy(null)
    }
  }

  async function unmapPort(mapping: TunnelPortMapping): Promise<void> {
    setBusy(mapping.internalPort)
    setError(null)
    try {
      await window.api.tunnels.unmapPort(mapping.internalPort)
      setMappings((current) => current.filter((item) => item.internalPort !== mapping.internalPort))
      setCheckResult(null)
    } catch (reason) {
      setError(errorCode(reason))
    } finally {
      setBusy(null)
    }
  }

  function numberOption(value: string): number | null {
    if (!/^\d+$/.test(value)) return null
    const parsed = Number(value)
    return Number.isSafeInteger(parsed) ? parsed : null
  }

  async function startRelay(): Promise<void> {
    if (!window.confirm(t('tunnels.relayStartConfirm'))) return
    const options = {
      bindPort: numberOption(relayOptions.bindPort),
      portStart: numberOption(relayOptions.portStart),
      portEnd: numberOption(relayOptions.portEnd),
      maxInvites: numberOption(relayOptions.maxInvites),
      maxConnections: numberOption(relayOptions.maxConnections),
      bandwidthLimitMBps: numberOption(relayOptions.bandwidthLimitMBps)
    }
    if (Object.values(options).some((value) => value === null)) {
      setError('INVALID_RELAY_OPTIONS')
      return
    }
    setBusy('relay-start')
    setError(null)
    try {
      const state = await window.api.tunnels.startRelay({
        bindPort: options.bindPort!,
        portStart: options.portStart!,
        portEnd: options.portEnd!,
        maxInvites: options.maxInvites!,
        maxConnections: options.maxConnections!,
        bandwidthLimitMBps: options.bandwidthLimitMBps!
      })
      setRelay(state)
    } catch (reason) {
      setError(errorCode(reason))
    } finally {
      setBusy(null)
    }
  }

  async function stopRelay(): Promise<void> {
    setBusy('relay-stop')
    setError(null)
    try {
      setRelay(await window.api.tunnels.stopRelay())
    } catch (reason) {
      setError(errorCode(reason))
    } finally {
      setBusy(null)
    }
  }

  async function createInvite(): Promise<void> {
    if (!relayHost.trim()) {
      setError('INVALID_RELAY_HOST')
      return
    }
    if (!publicHost.trim()) {
      setError('INVALID_PUBLIC_HOST')
      return
    }
    if (!window.confirm(t('tunnels.inviteConfirm'))) return
    setBusy('invite')
    setError(null)
    try {
      await window.api.tunnels.createInvite(relayHost, publicHost, inviteProtocol)
    } catch (reason) {
      setError(errorCode(reason))
    } finally {
      setBusy(null)
    }
  }

  async function revokeInvite(invite: TunnelInvite): Promise<void> {
    if (!window.confirm(t('tunnels.revokeConfirm'))) return
    setBusy(`revoke-${invite.id}`)
    setError(null)
    try {
      setRelay(await window.api.tunnels.revokeInvite(invite.id))
    } catch (reason) {
      setError(errorCode(reason))
    } finally {
      setBusy(null)
    }
  }

  async function importInvite(): Promise<void> {
    setBusy('import')
    setError(null)
    try {
      const invite = await window.api.tunnels.importInvite()
      if (!invite.cancelled) setActiveSection('connect')
      if (invite.protocol !== 'tcp') {
        setSelectedServerId('')
        setClientProxyProtocol(false)
      }
    } catch (reason) {
      setError(errorCode(reason))
    } finally {
      setBusy(null)
    }
  }

  async function startClient(): Promise<void> {
    const localPort = numberOption(clientLocalPort)
    if (localPort === null || localPort < 1024 || localPort > 65535) {
      setError('INVALID_FRP_PORT')
      return
    }
    const localUdpPort = client.protocol === 'both' ? numberOption(bedrockPort) : undefined
    if (
      localUdpPort !== undefined &&
      (localUdpPort === null || localUdpPort < 1024 || localUdpPort > 65535)
    ) {
      setError('INVALID_FRP_PORT')
      return
    }
    if (
      advancedClient &&
      clientLocalAddress !== '127.0.0.1' &&
      clientLocalAddress !== '::1' &&
      !window.confirm(t('tunnels.advancedExposeConfirm'))
    ) {
      return
    }
    setBusy('client-start')
    setError(null)
    try {
      setClient(
        await window.api.tunnels.startClient({
          localPort,
          localUdpPort: localUdpPort ?? undefined,
          serverId: selectedServerId || null,
          localAddress: advancedClient ? clientLocalAddress : '127.0.0.1',
          useEncryption: advancedClient && clientEncryption,
          useCompression: advancedClient && clientCompression,
          useProxyProtocol: advancedClient && clientProxyProtocol
        })
      )
    } catch (reason) {
      setError(errorCode(reason))
    } finally {
      setBusy(null)
    }
  }

  async function selectServer(serverId: string): Promise<void> {
    setSelectedServerId(serverId)
    const server = servers.find((item) => item.id === serverId)
    if (!serverId || !server) {
      setClientProxyProtocol(false)
      return
    }
    setError(null)
    try {
      if (server.core === 'velocity') {
        const config = await window.api.files.read(serverId, 'velocity.toml')
        if (!config.ok || config.kind !== 'text' || !config.content) {
          setError('SERVER_PROXY_CONFIG_MISSING')
          return
        }
        const bind = config.content.match(/^\s*bind\s*=\s*["']([^"']+)["']/m)?.[1]
        const configuredPort = bind?.match(/:(\d+)$/)?.[1]
        const parsedPort = Number(configuredPort)
        if (
          !configuredPort ||
          !Number.isInteger(parsedPort) ||
          parsedPort < 1024 ||
          parsedPort > 65535
        ) {
          setError('SERVER_PORT_INVALID')
          return
        }
        setClientLocalPort(configuredPort)
        setClientLocalAddress('127.0.0.1')
        setClientProxyProtocol(false)
        return
      }
      const properties = await window.api.props.read(serverId)
      if (!properties.exists) {
        setError('SERVER_PROPERTIES_NOT_FOUND')
        return
      }
      const configuredPort = properties.values['server-port'] ?? '25565'
      const parsedPort = Number(configuredPort)
      const validPort =
        /^\d+$/.test(configuredPort) &&
        Number.isInteger(parsedPort) &&
        parsedPort >= 1024 &&
        parsedPort <= 65535
      if (!validPort) {
        setError('SERVER_PORT_INVALID')
        return
      }
      setClientLocalPort(configuredPort)
      setClientLocalAddress('127.0.0.1')
      setClientProxyProtocol(false)
    } catch (reason) {
      setError(errorCode(reason))
    }
  }

  async function installBedrockBridge(): Promise<void> {
    if (!bedrockServerId) {
      setError('GEYSER_SERVER_REQUIRED')
      return
    }
    setBusy('bedrock-install')
    setError(null)
    setBedrockMessage('')
    try {
      const result = await window.api.mods.installBedrockBridge(
        bedrockServerId,
        bedrockAuthMode === 'floodgate'
      )
      const versionMessage = result.viaVersionInstalled
        ? ` ${t('tunnels.geyserViaVersionInstalled')}`
        : ''
      setBedrockMessage(
        `${t('tunnels.geyserInstalled')}: ${result.installed.join(', ')}.${versionMessage}`
      )
    } catch (reason) {
      setError(errorCode(reason))
    } finally {
      setBusy(null)
    }
  }

  async function configureBedrockBridge(): Promise<void> {
    const port = numberOption(bedrockPort)
    if (port === null || port < 1024 || port > 65535) {
      setError('INVALID_GEYSER_PORT')
      return
    }
    if (!bedrockServerId) {
      setError('GEYSER_SERVER_REQUIRED')
      return
    }
    setBusy('bedrock-configure')
    setError(null)
    setBedrockMessage('')
    try {
      await window.api.mods.configureBedrockBridge(bedrockServerId, port, bedrockAuthMode)
      setBedrockMessage(t('tunnels.geyserConfigured'))
    } catch (reason) {
      setError(errorCode(reason))
    } finally {
      setBusy(null)
    }
  }

  async function stopClient(): Promise<void> {
    setBusy('client-stop')
    setError(null)
    try {
      setClient(await window.api.tunnels.stopClient())
    } catch (reason) {
      setError(errorCode(reason))
    } finally {
      setBusy(null)
    }
  }

  async function copyLogs(lines: string[]): Promise<void> {
    setError(null)
    setLogNotice(null)
    try {
      await window.api.tunnels.copyText(lines.join('\n'))
      setLogNotice(t('tunnels.logsCopied'))
    } catch (reason) {
      setError(errorCode(reason))
    }
  }

  async function saveLogs(lines: string[]): Promise<void> {
    setError(null)
    setLogNotice(null)
    try {
      const result = await window.api.tunnels.saveLogs(lines.join('\n'))
      if (!result.cancelled && result.path) {
        setLogNotice(`${t('tunnels.logsSaved')}: ${result.path}`)
      }
    } catch (reason) {
      setError(errorCode(reason))
    }
  }

  const portIsValid = selectedPort() !== null
  const relayIsRunning = relay.status === 'running'
  const clientIsRunning = client.status === 'running'

  return (
    <div className="min-h-full min-w-0 p-6">
      <h1 className="text-2xl font-semibold">{t('tunnels.title')}</h1>
      <p className="mt-2 text-sm text-muted">{t('tunnels.description')}</p>

      <div className="mt-5 grid grid-cols-2 gap-2 sm:grid-cols-4">
        {(
          [
            ['direct', 'tunnels.sectionDirect'],
            ['relay', 'tunnels.sectionRelay'],
            ['connect', 'tunnels.sectionConnect'],
            ['bedrock', 'tunnels.sectionBedrock']
          ] as const
        ).map(([section, label]) => (
          <button
            key={section}
            type="button"
            aria-pressed={activeSection === section}
            onClick={() => setActiveSection(section)}
            className={`rounded-lg border px-3 py-2 text-sm ${
              activeSection === section
                ? 'border-teal bg-panel text-teal'
                : 'border-line bg-panel-2 text-muted'
            }`}
          >
            {t(label)}
            {section === 'relay' && relayIsRunning ? ' · ' + t('tunnels.status.running') : ''}
            {section === 'connect' && clientIsRunning ? ' · ' + t('tunnels.status.running') : ''}
          </button>
        ))}
      </div>
      {logNotice && (
        <p className="mt-3 break-all text-xs text-teal" role="status">
          {logNotice}
        </p>
      )}

      {activeSection === 'direct' && (
        <section className="mt-4 w-full min-w-0 rounded-xl border border-line bg-panel p-5">
          <h2 className="text-lg font-medium">{t('tunnels.directTitle')}</h2>
          <p className="mt-2 text-sm text-muted">{t('tunnels.directDescription')}</p>

          <div className="mt-5 flex flex-wrap items-end gap-3">
            <label className="flex flex-col gap-1 text-sm">
              <span>{t('tunnels.localPort')}</span>
              <input
                type="number"
                min="1"
                max="65535"
                step="1"
                value={port}
                onChange={(event) => {
                  setPort(event.target.value)
                  setCheckResult(null)
                }}
                className="w-36 rounded-lg border border-line bg-panel-2 px-3 py-2"
              />
            </label>
            <button
              type="button"
              disabled={!portIsValid || busy !== null}
              onClick={() => void mapPort()}
              className="rounded-lg bg-teal px-4 py-2 text-sm font-medium text-white disabled:opacity-50"
            >
              {busy === 'map' ? t('tunnels.working') : t('tunnels.openWithUpnp')}
            </button>
            <button
              type="button"
              disabled={!portIsValid || busy !== null || !probeConsent}
              onClick={() => void checkPort()}
              className="rounded-lg border border-line bg-panel-2 px-4 py-2 text-sm disabled:opacity-50"
            >
              {busy === 'check' ? t('tunnels.working') : t('tunnels.checkFromInternet')}
            </button>
            <button
              type="button"
              disabled={busy !== null}
              onClick={() => void loadExternalIp()}
              className="rounded-lg border border-line bg-panel-2 px-4 py-2 text-sm disabled:opacity-50"
            >
              {busy === 'ip' ? t('tunnels.working') : t('tunnels.getExternalIp')}
            </button>
          </div>

          <label className="mt-4 flex items-start gap-2 text-xs text-muted">
            <input
              type="checkbox"
              checked={probeConsent}
              onChange={(event) => setProbeConsent(event.target.checked)}
              className="mt-0.5 accent-teal"
            />
            <span>{t('tunnels.probeConsent')}</span>
          </label>
          <p className="mt-2 text-xs text-muted">{t('tunnels.privacyNote')}</p>

          {externalIp && (
            <div className="mt-4 rounded-lg border border-line bg-panel-2 p-3 text-sm">
              <span className="text-muted">{t('tunnels.publicIp')}: </span>
              <span className="font-mono">{externalIp}</span>
            </div>
          )}

          {checkResult && (
            <div
              className={
                'mt-3 rounded-lg border p-3 text-sm ' +
                (checkResult.online ? 'border-teal text-teal' : 'border-line text-muted')
              }
            >
              {checkResult.online ? t('tunnels.portReachable') : t('tunnels.portNotReachable')}
              <span className="ml-2 font-mono">
                {formatEndpoint(checkResult.ip, checkResult.port)}
              </span>
            </div>
          )}

          {mappings.map((mapping) => (
            <div
              key={`${mapping.internalPort}-${mapping.externalPort}`}
              className="mt-3 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-line bg-panel-2 p-3 text-sm"
            >
              <span>
                {t('tunnels.upnpMapped')}:{' '}
                <span className="font-mono">
                  {formatEndpoint(mapping.externalHost, mapping.externalPort)}
                </span>
              </span>
              <button
                type="button"
                disabled={busy !== null}
                onClick={() => void unmapPort(mapping)}
                className="rounded-lg border border-line px-3 py-1.5 text-xs disabled:opacity-50"
              >
                {busy === mapping.internalPort ? t('tunnels.working') : t('tunnels.removeMapping')}
              </button>
            </div>
          ))}

          <p className="mt-4 text-xs text-muted">{t('tunnels.firewallNote')}</p>
          <p className="mt-2 text-xs text-muted">{t('tunnels.mappingLifetimeNote')}</p>
          <p className="mt-2 text-xs text-muted">{t('tunnels.natWarning')}</p>
        </section>
      )}

      {activeSection === 'relay' && (
        <section className="mt-4 w-full min-w-0 rounded-xl border border-line bg-panel p-5">
          <h2 className="text-lg font-medium">{t('tunnels.relayTitle')}</h2>
          <p className="mt-2 text-sm text-muted">{t('tunnels.relayDescription')}</p>
          <p className="mt-3 rounded-lg border border-amber/40 bg-panel-2 p-3 text-xs text-amber">
            {t('tunnels.relayWarning')}
          </p>

          <div className="mt-4 grid gap-3 sm:grid-cols-2">
            {(
              [
                ['bindPort', 'tunnels.relayControlPort'],
                ['portStart', 'tunnels.relayPortStart'],
                ['portEnd', 'tunnels.relayPortEnd'],
                ['maxInvites', 'tunnels.relayMaxInvites'],
                ['maxConnections', 'tunnels.relayMaxConnections'],
                ['bandwidthLimitMBps', 'tunnels.relayBandwidth']
              ] as const
            ).map(([key, label]) => (
              <label key={key} className="flex flex-col gap-1 text-sm">
                <span>{t(label)}</span>
                <input
                  type="number"
                  min={
                    key === 'bindPort' || key === 'portStart' || key === 'portEnd' ? '1024' : '1'
                  }
                  max={
                    key === 'maxConnections'
                      ? '1000'
                      : key === 'bandwidthLimitMBps' || key === 'maxInvites'
                        ? '100'
                        : '65535'
                  }
                  step="1"
                  value={relayOptions[key]}
                  disabled={relayIsRunning || busy !== null}
                  onChange={(event) =>
                    setRelayOptions((current) => ({ ...current, [key]: event.target.value }))
                  }
                  className="rounded-lg border border-line bg-panel-2 px-3 py-2 disabled:opacity-50"
                />
              </label>
            ))}
          </div>
          <p className="mt-3 text-xs text-muted">{t('tunnels.relayForwardNote')}</p>
          <div className="mt-4 flex flex-wrap gap-3">
            {!relayIsRunning ? (
              <button
                type="button"
                disabled={busy !== null || relay.status === 'starting'}
                onClick={() => void startRelay()}
                className="rounded-lg bg-teal px-4 py-2 text-sm font-medium text-white disabled:opacity-50"
              >
                {relay.status === 'starting' || busy === 'relay-start'
                  ? t('tunnels.working')
                  : t('tunnels.startRelay')}
              </button>
            ) : (
              <button
                type="button"
                disabled={busy !== null}
                onClick={() => void stopRelay()}
                className="rounded-lg border border-line bg-panel-2 px-4 py-2 text-sm disabled:opacity-50"
              >
                {busy === 'relay-stop' ? t('tunnels.working') : t('tunnels.relayStop')}
              </button>
            )}
            <span className="self-center text-sm text-muted">
              {t(`tunnels.status.${relay.status}`)}
            </span>
          </div>

          {relayIsRunning && (
            <div className="mt-5 border-t border-line pt-4">
              <div className="grid gap-2 rounded-lg border border-line bg-panel-2 p-3 text-sm sm:grid-cols-3">
                <span>
                  {t('tunnels.relayMetrics.clients')}: {relay.metrics.clients}
                </span>
                <span>
                  {t('tunnels.relayMetrics.proxies')}: {relay.metrics.proxies}
                </span>
                <span>
                  {t('tunnels.relayMetrics.connections')}: {relay.metrics.connections}
                </span>
                <span>
                  {t('tunnels.relayMetrics.trafficIn')}: {formatBytes(relay.metrics.trafficInBytes)}
                </span>
                <span>
                  {t('tunnels.relayMetrics.trafficOut')}:{' '}
                  {formatBytes(relay.metrics.trafficOutBytes)}
                </span>
                <span className="text-muted">
                  {relay.metrics.error
                    ? t('tunnels.relayMetrics.unavailable')
                    : relay.metrics.updatedAt
                      ? `${t('tunnels.relayMetrics.updated')}: ${new Date(relay.metrics.updatedAt).toLocaleTimeString()}`
                      : t('tunnels.relayMetrics.loading')}
                </span>
              </div>
              <p className="mt-2 text-xs text-muted">{t('tunnels.relayMetrics.note')}</p>
              <div className="mt-3 flex flex-wrap items-end gap-3">
                <label className="flex min-w-56 flex-1 flex-col gap-1 text-sm">
                  <span>{t('tunnels.relayConnectionAddress')}</span>
                  <input
                    type="text"
                    value={relayHost}
                    onChange={(event) => setRelayHost(event.target.value)}
                    placeholder="192.168.0.76"
                    disabled={busy !== null}
                    className="rounded-lg border border-line bg-panel-2 px-3 py-2"
                  />
                </label>
                <button
                  type="button"
                  disabled={busy !== null}
                  onClick={() => void loadLocalIp()}
                  className="rounded-lg border border-line bg-panel-2 px-4 py-2 text-sm disabled:opacity-50"
                >
                  {busy === 'local-ip' ? t('tunnels.working') : t('tunnels.useLocalIp')}
                </button>
              </div>
              <p className="mt-1 text-xs text-muted">
                {localIpStatus === 'error'
                  ? t('tunnels.errors.localIpFailed')
                  : localIpStatus === 'not-found'
                    ? t('tunnels.localIpNotDetected')
                    : t('tunnels.relayConnectionAddressHelp')}
              </p>
              <div className="mt-3 flex flex-wrap items-end gap-3">
                <label className="flex min-w-56 flex-1 flex-col gap-1 text-sm">
                  <span>{t('tunnels.playerPublicAddress')}</span>
                  <input
                    type="text"
                    value={publicHost}
                    onChange={(event) => setPublicHost(event.target.value)}
                    placeholder="play.example.net"
                    disabled={busy !== null}
                    className="rounded-lg border border-line bg-panel-2 px-3 py-2"
                  />
                </label>
                <button
                  type="button"
                  disabled={busy !== null}
                  onClick={() => void loadExternalIp()}
                  className="rounded-lg border border-line bg-panel-2 px-4 py-2 text-sm disabled:opacity-50"
                >
                  {busy === 'ip' ? t('tunnels.working') : t('tunnels.useThisPublicIp')}
                </button>
              </div>
              <p className="mt-1 text-xs text-muted">{t('tunnels.playerPublicAddressHelp')}</p>
              <label className="mt-3 flex max-w-sm flex-col gap-1 text-sm">
                <span>{t('tunnels.inviteProtocol')}</span>
                <select
                  value={inviteProtocol}
                  onChange={(event) => {
                    if (
                      event.target.value === 'tcp' ||
                      event.target.value === 'udp' ||
                      event.target.value === 'both'
                    ) {
                      setInviteProtocol(event.target.value)
                    }
                  }}
                  disabled={busy !== null}
                  className="rounded-lg border border-line bg-panel-2 px-3 py-2 disabled:opacity-50"
                >
                  <option value="tcp">TCP</option>
                  <option value="udp">UDP — {t('tunnels.experimental')}</option>
                  <option value="both">{t('tunnels.bedrockProtocol')}</option>
                </select>
              </label>
              {inviteProtocol === 'udp' && (
                <p className="mt-2 text-xs text-amber">{t('tunnels.udpNote')}</p>
              )}
              {inviteProtocol === 'both' && (
                <p className="mt-2 text-xs text-amber">{t('tunnels.bedrockProtocolNote')}</p>
              )}
              <button
                type="button"
                disabled={busy !== null}
                onClick={() => void createInvite()}
                className="mt-3 rounded-lg bg-teal px-4 py-2 text-sm font-medium text-white disabled:opacity-50"
              >
                {busy === 'invite' ? t('tunnels.working') : t('tunnels.createInvite')}
              </button>
              <div className="mt-4 space-y-2">
                {relay.invites.map((invite) => (
                  <div
                    key={invite.id}
                    className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-line bg-panel-2 p-3 text-sm"
                  >
                    <span>
                      <span className="font-medium">{t('tunnels.playersConnectTo')}: </span>
                      <span className="font-mono">
                        {`${invite.protocol.toUpperCase()} ${formatEndpoint(invite.publicAddress, invite.remotePort)}`}
                      </span>
                      <span className="ml-2 text-muted">
                        {invite.active ? t('tunnels.inviteActive') : t('tunnels.inviteRevoked')}
                      </span>
                      <span className="mt-1 block text-xs text-muted">
                        {t('tunnels.frpcConnectsTo')}:{' '}
                        <span className="font-mono">
                          {formatEndpoint(invite.serverAddress, relay.bindPort ?? 7000)}
                        </span>
                      </span>
                    </span>
                    {invite.active && (
                      <button
                        type="button"
                        disabled={busy !== null}
                        onClick={() => void revokeInvite(invite)}
                        className="rounded-lg border border-line px-3 py-1.5 text-xs disabled:opacity-50"
                      >
                        {busy === `revoke-${invite.id}`
                          ? t('tunnels.working')
                          : t('tunnels.revokeInvite')}
                      </button>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}
          {relay.output.length > 0 && (
            <details className="mt-3 text-xs">
              <summary className="cursor-pointer text-muted">{t('tunnels.processOutput')}</summary>
              <div className="mt-2 flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => void copyLogs(relay.output)}
                  className="rounded-lg border border-line px-3 py-1.5 text-xs"
                >
                  {t('tunnels.copyLogs')}
                </button>
                <button
                  type="button"
                  onClick={() => void saveLogs(relay.output)}
                  className="rounded-lg border border-line px-3 py-1.5 text-xs"
                >
                  {t('tunnels.saveLogs')}
                </button>
              </div>
              <pre className="mt-2 max-h-64 select-text overflow-auto whitespace-pre-wrap break-words rounded-lg bg-panel-2 p-3 font-mono">
                {relay.output.join('\n')}
              </pre>
            </details>
          )}
        </section>
      )}

      {activeSection === 'connect' && (
        <section className="mt-4 w-full min-w-0 rounded-xl border border-line bg-panel p-5">
          <h2 className="text-lg font-medium">{t('tunnels.connectTitle')}</h2>
          <p className="mt-2 text-sm text-muted">{t('tunnels.connectDescription')}</p>
          <div className="mt-4 flex flex-wrap items-end gap-3">
            <label className="flex min-w-56 flex-col gap-1 text-sm">
              <span>{t('tunnels.serverBinding')}</span>
              <select
                value={selectedServerId}
                onChange={(event) => void selectServer(event.target.value)}
                disabled={
                  clientIsRunning ||
                  busy !== null ||
                  (client.protocol !== 'tcp' && client.protocol !== 'both')
                }
                className="rounded-lg border border-line bg-panel-2 px-3 py-2 disabled:opacity-50"
              >
                <option value="">{t('tunnels.manualPort')}</option>
                {servers.map((server) => (
                  <option key={server.id} value={server.id}>
                    {server.name}
                  </option>
                ))}
              </select>
            </label>
            <button
              type="button"
              disabled={busy !== null || clientIsRunning}
              onClick={() => void importInvite()}
              className="rounded-lg border border-line bg-panel-2 px-4 py-2 text-sm disabled:opacity-50"
            >
              {busy === 'import' ? t('tunnels.working') : t('tunnels.importInvite')}
            </button>
            <label className="flex flex-col gap-1 text-sm">
              <span>
                {client.protocol === 'udp'
                  ? t('tunnels.localUdpPort')
                  : t('tunnels.localServerPort')}
              </span>
              <input
                type="number"
                min="1024"
                max="65535"
                step="1"
                value={clientLocalPort}
                disabled={clientIsRunning || busy !== null || !!selectedServerId}
                onChange={(event) => setClientLocalPort(event.target.value)}
                className="w-36 rounded-lg border border-line bg-panel-2 px-3 py-2 disabled:opacity-50"
              />
            </label>
            {client.protocol === 'both' && (
              <label className="flex flex-col gap-1 text-sm">
                <span>{t('tunnels.localUdpPort')}</span>
                <input
                  type="number"
                  min="1024"
                  max="65535"
                  step="1"
                  value={bedrockPort}
                  disabled={clientIsRunning || busy !== null}
                  onChange={(event) => setBedrockPort(event.target.value)}
                  className="w-36 rounded-lg border border-line bg-panel-2 px-3 py-2 disabled:opacity-50"
                />
              </label>
            )}
            {!clientIsRunning ? (
              <button
                type="button"
                disabled={busy !== null || client.status === 'starting'}
                onClick={() => void startClient()}
                className="rounded-lg bg-teal px-4 py-2 text-sm font-medium text-white disabled:opacity-50"
              >
                {client.status === 'starting' || busy === 'client-start'
                  ? t('tunnels.working')
                  : t('tunnels.connect')}
              </button>
            ) : (
              <button
                type="button"
                disabled={busy !== null}
                onClick={() => void stopClient()}
                className="rounded-lg border border-line bg-panel-2 px-4 py-2 text-sm disabled:opacity-50"
              >
                {busy === 'client-stop' ? t('tunnels.working') : t('tunnels.disconnect')}
              </button>
            )}
            <span className="self-center text-sm text-muted">
              {t(`tunnels.status.${client.status}`)}
            </span>
          </div>
          <label className="mt-4 flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={advancedClient}
              onChange={(event) => {
                setAdvancedClient(event.target.checked)
                if (!event.target.checked) setClientProxyProtocol(false)
              }}
              disabled={clientIsRunning || busy !== null}
              className="accent-teal"
            />
            <span>{t('tunnels.advancedClient')}</span>
          </label>
          {advancedClient && (
            <div className="mt-3 grid gap-3 rounded-lg border border-line bg-panel-2 p-3 sm:grid-cols-2">
              <label className="flex flex-col gap-1 text-sm">
                <span>{t('tunnels.localAddress')}</span>
                <input
                  type="text"
                  value={clientLocalAddress}
                  onChange={(event) => setClientLocalAddress(event.target.value)}
                  disabled={clientIsRunning || busy !== null || !!selectedServerId}
                  className="rounded-lg border border-line bg-panel px-3 py-2 disabled:opacity-50"
                />
              </label>
              <label className="flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={clientEncryption}
                  onChange={(event) => setClientEncryption(event.target.checked)}
                  disabled={clientIsRunning || busy !== null}
                  className="accent-teal"
                />
                <span>{t('tunnels.extraEncryption')}</span>
              </label>
              <label className="flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={clientCompression}
                  onChange={(event) => setClientCompression(event.target.checked)}
                  disabled={clientIsRunning || busy !== null}
                  className="accent-teal"
                />
                <span>{t('tunnels.compression')}</span>
              </label>
              {servers.find((server) => server.id === selectedServerId)?.core === 'velocity' &&
                (client.protocol === 'tcp' || client.protocol === 'both') && (
                  <>
                    <label className="flex items-center gap-2 text-sm">
                      <input
                        type="checkbox"
                        checked={clientProxyProtocol}
                        onChange={(event) => setClientProxyProtocol(event.target.checked)}
                        disabled={clientIsRunning || busy !== null}
                        className="accent-teal"
                      />
                      <span>{t('tunnels.proxyProtocol')}</span>
                    </label>
                    <p className="text-xs text-muted sm:col-span-2">
                      {t('tunnels.proxyProtocolNote')}
                    </p>
                  </>
                )}
              {clientLocalAddress !== '127.0.0.1' && clientLocalAddress !== '::1' && (
                <p className="text-xs text-amber sm:col-span-2">
                  {t('tunnels.advancedClientWarning')}
                </p>
              )}
            </div>
          )}
          {client.publicAddress && client.remotePort && (
            <p className="mt-3 text-sm text-muted">
              {t('tunnels.forwardingTo')}{' '}
              <span className="font-mono">
                {`${client.protocol === 'both' ? 'TCP + UDP' : (client.protocol?.toUpperCase() ?? 'TCP')} ${formatEndpoint(client.publicAddress, client.remotePort)}`}
              </span>
            </p>
          )}
          {client.serverAddress && (
            <p className="mt-2 text-xs text-muted">
              {t('tunnels.frpcConnectsTo')}:{' '}
              <span className="font-mono">
                {formatEndpoint(client.serverAddress, client.serverPort ?? 7000)}
              </span>
            </p>
          )}
          {selectedServerId && !clientIsRunning && (
            <p className="mt-2 text-xs text-muted">{t('tunnels.serverBindingNote')}</p>
          )}
          {client.serverName && (
            <p className="mt-2 text-sm text-muted">
              {t('tunnels.boundServer')}: <span className="font-medium">{client.serverName}</span>
            </p>
          )}
          {client.localAddress && client.localPort && (
            <p className="mt-2 text-sm text-muted">
              {t('tunnels.localTarget')}:{' '}
              <span className="font-mono">
                {client.protocol === 'both'
                  ? `TCP ${formatEndpoint(client.localAddress, client.localPort)} · UDP ${formatEndpoint(client.localAddress, client.localUdpPort ?? client.localPort)}`
                  : `${formatEndpoint(client.localAddress, client.localPort)} (${client.protocol?.toUpperCase() ?? 'TCP'})`}
              </span>
            </p>
          )}
          {client.useProxyProtocol && (
            <p className="mt-2 text-sm text-muted">{t('tunnels.proxyProtocolEnabled')}</p>
          )}
          {clientIsRunning && (
            <p className="mt-3 text-sm text-muted">
              {t('tunnels.controlLatency')}:{' '}
              <span className="font-mono">
                {client.latencyMs !== null
                  ? `${client.latencyMs} ms`
                  : client.latencyError
                    ? t('tunnels.latencyUnavailable')
                    : t('tunnels.relayMetrics.loading')}
              </span>
            </p>
          )}
          {client.output.length > 0 && (
            <details className="mt-3 text-xs">
              <summary className="cursor-pointer text-muted">{t('tunnels.processOutput')}</summary>
              <div className="mt-2 flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => void copyLogs(client.output)}
                  className="rounded-lg border border-line px-3 py-1.5 text-xs"
                >
                  {t('tunnels.copyLogs')}
                </button>
                <button
                  type="button"
                  onClick={() => void saveLogs(client.output)}
                  className="rounded-lg border border-line px-3 py-1.5 text-xs"
                >
                  {t('tunnels.saveLogs')}
                </button>
              </div>
              <pre className="mt-2 max-h-64 select-text overflow-auto whitespace-pre-wrap break-words rounded-lg bg-panel-2 p-3 font-mono">
                {client.output.join('\n')}
              </pre>
            </details>
          )}
        </section>
      )}

      {activeSection === 'bedrock' && (
        <section className="mt-4 w-full min-w-0 rounded-2xl border border-line bg-panel p-5">
          <h2 className="text-lg font-semibold">{t('tunnels.geyserTitle')}</h2>
          <p className="mt-2 text-sm text-muted">{t('tunnels.geyserDescription')}</p>
          <div className="mt-4 flex flex-wrap items-end gap-3">
            <label className="flex min-w-56 flex-col gap-1 text-sm">
              <span>{t('tunnels.geyserServer')}</span>
              <select
                value={bedrockServerId}
                onChange={(event) => setBedrockServerId(event.target.value)}
                disabled={busy !== null}
                className="rounded-lg border border-line bg-panel-2 px-3 py-2 disabled:opacity-50"
              >
                <option value="">{t('tunnels.geyserSelectServer')}</option>
                {servers
                  .filter((server) =>
                    ['paper', 'purpur', 'folia', 'velocity'].includes(server.core)
                  )
                  .map((server) => (
                    <option key={server.id} value={server.id}>
                      {server.name}
                    </option>
                  ))}
              </select>
            </label>
            <label className="flex flex-col gap-1 text-sm">
              <span>{t('tunnels.geyserPort')}</span>
              <input
                type="number"
                min="1024"
                max="65535"
                step="1"
                value={bedrockPort}
                onChange={(event) => setBedrockPort(event.target.value)}
                disabled={busy !== null}
                className="w-36 rounded-lg border border-line bg-panel-2 px-3 py-2 disabled:opacity-50"
              />
            </label>
            <label className="flex flex-col gap-1 text-sm">
              <span>{t('tunnels.geyserAuthentication')}</span>
              <select
                value={bedrockAuthMode}
                onChange={(event) => {
                  if (event.target.value === 'online' || event.target.value === 'floodgate') {
                    setBedrockAuthMode(event.target.value)
                  }
                }}
                disabled={busy !== null}
                className="rounded-lg border border-line bg-panel-2 px-3 py-2 disabled:opacity-50"
              >
                <option value="floodgate">{t('tunnels.geyserFloodgateMode')}</option>
                <option value="online">{t('tunnels.geyserOnlineMode')}</option>
              </select>
            </label>
            <button
              type="button"
              disabled={busy !== null || !bedrockServerId}
              onClick={() => void installBedrockBridge()}
              className="rounded-lg bg-teal px-4 py-2 text-sm font-medium text-white disabled:opacity-50"
            >
              {busy === 'bedrock-install' ? t('tunnels.working') : t('tunnels.geyserInstall')}
            </button>
            <button
              type="button"
              disabled={busy !== null || !bedrockServerId}
              onClick={() => void configureBedrockBridge()}
              className="rounded-lg border border-line bg-panel-2 px-4 py-2 text-sm disabled:opacity-50"
            >
              {busy === 'bedrock-configure' ? t('tunnels.working') : t('tunnels.geyserConfigure')}
            </button>
          </div>
          <p className="mt-3 text-xs text-muted">{t('tunnels.geyserInstructions')}</p>
          {bedrockMessage && <p className="mt-3 text-sm text-teal">{bedrockMessage}</p>}
        </section>
      )}

      {error && (
        <p className="mt-4 text-sm text-amber">{t(errorKeys[error] ?? 'tunnels.errors.unknown')}</p>
      )}
    </div>
  )
}
