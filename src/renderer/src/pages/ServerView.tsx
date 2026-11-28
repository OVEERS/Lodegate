import { useCallback, useEffect, useRef, useState } from 'react'
import type { JSX } from 'react'
import { useI18n } from '../i18n/I18nProvider'
import ServerSettingsTab from './ServerSettingsTab'
import ServerFilesTab from './ServerFilesTab'
import ServerLaunchTab from './ServerLaunchTab'
import ErrorBoundary from '../components/ErrorBoundary'
import PlayerManagerTab from './PlayerManagerTab'
import ModsManagerTab from './ModsManagerTab'
import WorldManagerTab from './WorldManagerTab'

interface Props {
  server: ServerConfig
  onBack: () => void
}

type Tab =
  | 'overview'
  | 'players'
  | 'mods'
  | 'plugins'
  | 'world'
  | 'files'
  | 'launch'
  | 'scheduler'
  | 'settings'

const TABS: Tab[] = [
  'overview',
  'players',
  'mods',
  'plugins',
  'world',
  'files',
  'launch',
  'scheduler',
  'settings'
]

const statusColor: Record<ServerStatus, string> = {
  stopped: 'bg-muted',
  installing: 'bg-amber',
  starting: 'bg-amber',
  running: 'bg-teal',
  stopping: 'bg-amber'
}

function localizeRunnerMessage(message: string, t: (key: string) => string): string {
  const conflict = message.match(/^PORT_CONFLICT:(\d+):(.*)$/)
  if (conflict) {
    return t('console.portConflict').replace('{port}', conflict[1]).replace('{server}', conflict[2])
  }
  const occupied = message.match(/^\[Lodegate\] PORT_IN_USE:(\d+)$/)
  if (occupied) return t('console.portInUse').replace('{port}', occupied[1])
  return message
}

function StatCard({ label, value }: { label: string; value: string }): JSX.Element {
  return (
    <div className="rounded-xl border border-line bg-panel p-4">
      <div className="text-xs text-muted">{label}</div>
      <div className="mt-2 text-xl font-semibold">{value}</div>
    </div>
  )
}

function formatConnectionEndpoint(host: string, port: number): string {
  return host.includes(':') ? `[${host}]:${port}` : `${host}:${port}`
}

async function readConnectionPort(server: ServerConfig): Promise<number> {
  if (server.core === 'velocity') {
    const config = await window.api.files.read(server.id, 'velocity.toml')
    if (!config.ok || config.kind !== 'text' || !config.content) {
      throw new Error('VELOCITY_CONFIG_UNAVAILABLE')
    }
    const bind = config.content.match(/^\s*bind\s*=\s*["']([^"']+)["']/m)?.[1]
    const value = bind?.match(/:(\d+)$/)?.[1]
    const port = Number(value)
    if (!value || !Number.isInteger(port) || port < 1 || port > 65535) {
      throw new Error('SERVER_PORT_INVALID')
    }
    return port
  }

  const properties = await window.api.props.read(server.id)
  const value = properties.values['server-port'] ?? '25565'
  const port = Number(value)
  if (
    !properties.exists ||
    !/^\d+$/.test(value) ||
    !Number.isInteger(port) ||
    port < 1 ||
    port > 65535
  ) {
    throw new Error('SERVER_PORT_INVALID')
  }
  return port
}

function ServerConnectionCard({ server }: { server: ServerConfig }): JSX.Element {
  const { t } = useI18n()
  const [publicIp, setPublicIp] = useState<string | null>(null)
  const [serverPort, setServerPort] = useState<number | null>(null)
  const [client, setClient] = useState<TunnelClientState | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [copied, setCopied] = useState(false)
  const relayClient = client?.status === 'running' && client.serverId === server.id ? client : null
  const boundRelay = relayClient !== null
  const relayEndpoint =
    relayClient?.remotePort && relayClient.publicAddress
      ? formatConnectionEndpoint(relayClient.publicAddress, relayClient.remotePort)
      : null
  const directEndpoint =
    publicIp && serverPort ? formatConnectionEndpoint(publicIp, serverPort) : null
  const endpoint = boundRelay ? relayEndpoint : directEndpoint

  const readEndpointInfo = useCallback(async (): Promise<{
    ip: string | null
    port: number | null
    client: TunnelClientState
  }> => {
    const [state, directInfo] = await Promise.all([
      window.api.tunnels.frpState(),
      Promise.allSettled([window.api.tunnels.externalIp(), readConnectionPort(server)])
    ])
    const [ipResult, portResult] = directInfo
    return {
      ip: ipResult.status === 'fulfilled' ? ipResult.value : null,
      port: portResult.status === 'fulfilled' ? portResult.value : null,
      client: state.client
    }
  }, [server])

  const applyEndpointInfo = useCallback(
    (info: Awaited<ReturnType<typeof readEndpointInfo>>): void => {
      setPublicIp(info.ip)
      setServerPort(info.port)
      setClient(info.client)
      const tunnelHasPublicEndpoint =
        info.client.status === 'running' &&
        info.client.serverId === server.id &&
        !!info.client.publicAddress &&
        !!info.client.remotePort
      setError(
        !tunnelHasPublicEndpoint && (!info.ip || !info.port)
          ? t('console.serverEndpointUnavailable')
          : ''
      )
    },
    [server.id, t]
  )

  async function refresh(): Promise<void> {
    setLoading(true)
    setError('')
    try {
      const info = await readEndpointInfo()
      applyEndpointInfo(info)
    } catch {
      setError(t('console.serverEndpointUnavailable'))
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    let active = true
    const unsubscribe = window.api.tunnels.onFrpState((state) => {
      if (active) setClient(state.client)
    })
    async function loadInitialInfo(): Promise<void> {
      try {
        const info = await readEndpointInfo()
        if (!active) return
        applyEndpointInfo(info)
      } catch {
        if (active) setError(t('console.serverEndpointUnavailable'))
      } finally {
        if (active) setLoading(false)
      }
    }
    void loadInitialInfo()
    return () => {
      active = false
      unsubscribe()
    }
  }, [readEndpointInfo, applyEndpointInfo, t])

  async function copyEndpoint(): Promise<void> {
    if (!endpoint) return
    setError('')
    try {
      await window.api.tunnels.copyText(endpoint)
      setCopied(true)
      window.setTimeout(() => setCopied(false), 1800)
    } catch {
      setError(t('tunnels.errors.logCopyFailed'))
    }
  }

  return (
    <section className="mt-4 rounded-xl border border-line bg-panel p-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <div className="text-xs text-muted">{t('console.serverEndpointTitle')}</div>
          <div className="mt-1 text-xs text-teal">
            {boundRelay ? t('console.serverEndpointRelay') : t('console.serverEndpointDirect')}
          </div>
          {endpoint ? (
            <div className="mt-1 break-all font-mono text-lg">{endpoint}</div>
          ) : (
            <div className="mt-1 text-sm text-muted">
              {loading ? t('tunnels.working') : t('console.serverEndpointUnavailable')}
            </div>
          )}
        </div>
        <div className="flex gap-2">
          <button
            type="button"
            disabled={loading}
            onClick={() => void refresh()}
            className="rounded-lg border border-line bg-panel-2 px-3 py-2 text-xs disabled:opacity-50"
          >
            {t('console.refreshEndpoint')}
          </button>
          <button
            type="button"
            disabled={!endpoint}
            onClick={() => void copyEndpoint()}
            className="rounded-lg border border-line bg-panel-2 px-3 py-2 text-xs disabled:opacity-50"
          >
            {copied ? t('tunnels.logsCopied') : t('console.copyEndpoint')}
          </button>
        </div>
      </div>
      <p className="mt-2 text-xs text-muted">
        {boundRelay ? t('console.serverEndpointRelayNote') : t('console.serverEndpointDirectNote')}
      </p>
      {error && <p className="mt-2 text-xs text-amber">{error}</p>}
    </section>
  )
}

export default function ServerView({ server, onBack }: Props): JSX.Element {
  const { t } = useI18n()
  const [tab, setTab] = useState<Tab>('overview')
  const [status, setStatus] = useState<ServerStatus>('stopped')
  const [lines, setLines] = useState<string[]>([])
  const [players, setPlayers] = useState<string[]>([])
  const [stats, setStats] = useState<ServerStats>({ ramMb: 0, cpu: 0, tps: null })
  const [backups, setBackups] = useState<{ id: string; createdAt: number }[]>([])
  const [backupMessage, setBackupMessage] = useState('')
  const [backupBusy, setBackupBusy] = useState(false)
  const [maxPlayers, setMaxPlayers] = useState(20)
  const [command, setCommand] = useState('')
  const [error, setError] = useState('')
  const [eulaOpen, setEulaOpen] = useState(false)
  const [eulaChecked, setEulaChecked] = useState(false)
  const [propsExists, setPropsExists] = useState(false)
  const [blockedOpen, setBlockedOpen] = useState(false)
  const logRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    window.api.runner.state(server.id).then((s) => {
      setStatus(s.status)
      setLines(s.log)
      setPlayers(s.players)
      setStats(s.stats)
      setMaxPlayers(s.maxPlayers)
    })

    const offLog = window.api.runner.onLog((d) => {
      if (d.id !== server.id) return
      setLines((prev) => [...prev.slice(-999), d.line])
    })
    const offStatus = window.api.runner.onStatus((d) => {
      if (d.id !== server.id) return
      setStatus(d.status)
      if (d.status === 'running') {
        window.api.runner.state(server.id).then((s) => setMaxPlayers(s.maxPlayers))
      }
    })
    const offPlayers = window.api.runner.onPlayers((d) => {
      if (d.id === server.id) setPlayers(d.players)
    })
    const offStats = window.api.runner.onStats((d) => {
      if (d.id === server.id) setStats({ ramMb: d.ramMb, cpu: d.cpu, tps: d.tps })
    })
    return () => {
      offLog()
      offStatus()
      offPlayers()
      offStats()
    }
  }, [server.id])

  useEffect(() => {
    window.api.backups
      .list(server.id)
      .then(setBackups)
      .catch((e) => setBackupMessage(e instanceof Error ? e.message : String(e)))
  }, [server.id])

  // Проверяем, создан ли server.properties (от этого зависит замок на вкладке)
  useEffect(() => {
    let active = true
    window.api.props.exists(server.id).then((exists) => {
      if (active) setPropsExists(exists)
    })
    return () => {
      active = false
    }
  }, [server.id, status])

  useEffect(() => {
    const el = logRef.current
    if (el) el.scrollTop = el.scrollHeight
  }, [lines, tab])

  async function selectTab(id: Tab): Promise<void> {
    if (id === 'settings') {
      const [exists, state] = await Promise.all([
        window.api.props.exists(server.id),
        window.api.runner.state(server.id)
      ])
      setPropsExists(exists)
      setStatus(state.status)
      if (!server.installed || state.status !== 'stopped' || !exists) {
        setBlockedOpen(true)
        return
      }
    }
    setTab(id)
  }

  async function start(): Promise<void> {
    setError('')
    const accepted = await window.api.runner.eulaStatus(server.id)
    if (!accepted) {
      setEulaChecked(false)
      setEulaOpen(true)
      return
    }
    const res = await window.api.runner.start(server.id)
    if (!res.ok) setError(res.error ?? 'error')
  }

  async function acceptEula(): Promise<void> {
    await window.api.runner.acceptEula(server.id)
    setEulaOpen(false)
    const res = await window.api.runner.start(server.id)
    if (!res.ok) setError(res.error ?? 'error')
  }

  async function sendCommand(text?: string): Promise<void> {
    const value = (text ?? command).trim()
    if (!value) return
    if (text === undefined) setCommand('')
    await window.api.runner.command(server.id, value)
  }

  async function createBackup(): Promise<void> {
    setBackupBusy(true)
    setBackupMessage('')
    try {
      await window.api.backups.create(server.id)
      setBackups(await window.api.backups.list(server.id))
      setBackupMessage(t('backup.created'))
    } catch (e) {
      setBackupMessage(`${t('backup.error')}: ${e instanceof Error ? e.message : String(e)}`)
    } finally {
      setBackupBusy(false)
    }
  }

  async function restoreBackup(id: string): Promise<void> {
    if (!window.confirm(t('backup.confirmRestore'))) return
    setBackupBusy(true)
    setBackupMessage('')
    try {
      await window.api.backups.restore(server.id, id)
      setBackups(await window.api.backups.list(server.id))
      setBackupMessage(t('backup.restored'))
    } catch (e) {
      setBackupMessage(`${t('backup.error')}: ${e instanceof Error ? e.message : String(e)}`)
    } finally {
      setBackupBusy(false)
    }
  }

  async function cloneServer(): Promise<void> {
    setBackupBusy(true)
    setBackupMessage('')
    try {
      await window.api.backups.clone(server.id, `${server.name} (${t('backup.testSuffix')})`)
      onBack()
    } catch (e) {
      setBackupMessage(`${t('backup.error')}: ${e instanceof Error ? e.message : String(e)}`)
      setBackupBusy(false)
    }
  }

  const canStart = status === 'stopped'
  const canStop = status === 'starting' || status === 'running'
  const live = status !== 'stopped'
  const modCore = ['fabric', 'forge', 'neoforge'].includes(server.core)
  const pluginCore = ['paper', 'purpur', 'folia', 'velocity'].includes(server.core)
  const visibleTabs = TABS.filter((id) => {
    if (id === 'mods') return modCore
    if (id === 'plugins') return pluginCore
    if (server.core === 'velocity' && (id === 'players' || id === 'world')) return false
    return true
  })

  const quick: { label: string; cmd: string }[] = [
    { label: t('overview.save'), cmd: 'save-all' },
    { label: t('overview.day'), cmd: 'time set day' },
    { label: t('overview.night'), cmd: 'time set night' },
    { label: t('overview.list'), cmd: 'list' }
  ]
  if (server.core === 'paper') quick.push({ label: t('overview.plugins'), cmd: 'plugins' })

  const ramText = live
    ? `${(stats.ramMb / 1024).toFixed(1)} GB / ${server.maxRamMb / 1024} GB`
    : `0 GB / ${server.maxRamMb / 1024} GB`

  return (
    <div className="flex h-full min-w-0 flex-col overflow-y-auto p-6">
      <button onClick={onBack} className="mb-4 w-fit text-sm text-muted hover:text-text">
        ← {t('console.back')}
      </button>

      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-semibold">{server.name}</h1>
          <div className="mt-1 flex items-center gap-2 text-xs text-muted">
            <span className={'inline-block h-2 w-2 rounded-full ' + statusColor[status]} />
            {t('console.status_' + status)} · {server.core} {server.mcVersion}
          </div>
        </div>
        <div className="flex gap-2">
          <button
            onClick={start}
            disabled={!canStart}
            className="rounded-lg bg-teal px-4 py-2 text-sm font-medium text-bg disabled:opacity-40"
          >
            {t('console.start')}
          </button>
          <button
            onClick={() => window.api.runner.stop(server.id)}
            disabled={!canStop}
            className="rounded-lg border border-line px-4 py-2 text-sm text-text disabled:opacity-40"
          >
            {t('console.stop')}
          </button>
        </div>
      </div>

      <ServerConnectionCard key={server.id} server={server} />

      <div className="mt-6 flex gap-1 overflow-x-auto border-b border-line">
        {visibleTabs.map((id) => (
          <button
            key={id}
            onClick={() => selectTab(id)}
            className={
              'whitespace-nowrap border-b-2 px-3 py-2 text-sm transition-colors ' +
              (tab === id
                ? 'border-teal text-teal'
                : 'border-transparent text-muted hover:text-text')
            }
          >
            {id === 'settings' && (!server.installed || status !== 'stopped' || !propsExists)
              ? '🔒 '
              : ''}
            {t('tabs.' + id)}
          </button>
        ))}
      </div>

      {error && (
        <div className="mt-4 rounded-lg border border-amber/40 bg-amber/10 px-3 py-2 text-xs text-amber">
          {t('console.startError')}: {localizeRunnerMessage(error, t)}
        </div>
      )}

      {tab !== 'overview' &&
        tab !== 'settings' &&
        tab !== 'files' &&
        tab !== 'launch' &&
        tab !== 'players' &&
        tab !== 'plugins' &&
        tab !== 'mods' &&
        tab !== 'world' && (
          <div className="mt-6 flex flex-1 items-center justify-center rounded-xl border border-dashed border-line text-sm text-muted">
            {t('tabs.soon')}
          </div>
        )}

      {tab === 'players' && (
        <ErrorBoundary key={`${server.id}-players`}>
          <PlayerManagerTab server={server} status={status} onlinePlayers={players} />
        </ErrorBoundary>
      )}
      {(tab === 'plugins' || tab === 'mods') && (
        <ErrorBoundary key={`${server.id}-mods`}>
          <ModsManagerTab server={server} status={status} kind={modCore ? 'mod' : 'plugin'} />
        </ErrorBoundary>
      )}
      {tab === 'world' && (
        <ErrorBoundary key={`${server.id}-world`}>
          <WorldManagerTab server={server} status={status} />
        </ErrorBoundary>
      )}

      {tab === 'settings' && (
        <div className="mt-6 flex min-h-0 flex-1 flex-col">
          <ServerSettingsTab server={server} status={status} />
        </div>
      )}

      {tab === 'files' && (
        <div className="mt-6 flex min-h-0 flex-1 flex-col">
          <ServerFilesTab server={server} status={status} />
        </div>
      )}

      {tab === 'launch' && (
        <div className="mt-6 flex min-h-0 flex-1 flex-col">
          <ErrorBoundary key={server.id}>
            <ServerLaunchTab server={server} status={status} />
          </ErrorBoundary>
        </div>
      )}

      {tab === 'overview' && (
        <div className="mt-6 flex min-h-0 flex-1 flex-col gap-4">
          <div className="grid grid-cols-5 gap-3">
            <StatCard label={t('overview.ram')} value={ramText} />
            <StatCard label={t('overview.cpu')} value={`${live ? stats.cpu.toFixed(1) : '0.0'}%`} />
            <StatCard label={t('overview.players')} value={`${players.length} / ${maxPlayers}`} />
            <StatCard
              label={t('overview.tps')}
              value={stats.tps === null ? '—' : stats.tps.toFixed(1)}
            />
            <StatCard
              label={t('overview.java')}
              value={server.javaMajor ? `Java ${server.javaMajor}` : '—'}
            />
          </div>

          <div className="rounded-xl border border-line bg-panel p-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <div className="text-sm font-medium">{t('backup.title')}</div>
                <div className="mt-1 text-xs text-muted">
                  {backups.length === 0
                    ? t('backup.empty')
                    : backups.slice(0, 3).map((backup) => (
                        <div
                          key={backup.id}
                          className="mt-1 flex items-center justify-between gap-3"
                        >
                          <span>{new Date(backup.createdAt).toLocaleString()}</span>
                          <button
                            onClick={() => restoreBackup(backup.id)}
                            disabled={status !== 'stopped' || backupBusy}
                            className="text-teal hover:underline disabled:opacity-40"
                          >
                            {t('backup.restore')}
                          </button>
                        </div>
                      ))}
                </div>
              </div>
              <div className="flex gap-2">
                <button
                  onClick={createBackup}
                  disabled={status !== 'stopped' || backupBusy}
                  className="rounded-lg border border-line px-3 py-2 text-xs disabled:opacity-40"
                >
                  {t('backup.create')}
                </button>
                <button
                  onClick={cloneServer}
                  disabled={status !== 'stopped' || backupBusy}
                  className="rounded-lg border border-line px-3 py-2 text-xs disabled:opacity-40"
                >
                  {t('backup.clone')}
                </button>
              </div>
            </div>
            {backupMessage && <div className="mt-2 text-xs text-muted">{backupMessage}</div>}
          </div>

          <div className="flex min-h-0 flex-1 flex-col rounded-xl border border-line bg-panel">
            <div className="border-b border-line px-4 py-2 text-xs text-muted">
              {t('console.title')}
            </div>
            <div
              ref={logRef}
              className="min-h-0 flex-1 select-text overflow-y-auto px-4 py-3 font-mono text-xs leading-5"
            >
              {lines.map((line, i) => (
                <div
                  key={i}
                  className={
                    /WARN/.test(line)
                      ? 'text-amber'
                      : /ERROR|Exception/.test(line)
                        ? 'text-red-400'
                        : 'text-text'
                  }
                >
                  {localizeRunnerMessage(line, t)}
                </div>
              ))}
            </div>
            <div className="flex gap-2 border-t border-line p-3">
              <input
                value={command}
                onChange={(e) => setCommand(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && sendCommand()}
                disabled={!live}
                placeholder={t('console.commandPlaceholder')}
                className="flex-1 rounded-lg border border-line bg-panel-2 px-3 py-2 font-mono text-xs outline-none focus:border-teal disabled:opacity-40"
              />
              <button
                onClick={() => sendCommand()}
                disabled={!live}
                className="rounded-lg border border-line px-4 py-2 text-xs disabled:opacity-40"
              >
                {t('console.send')}
              </button>
            </div>
            <div className="flex flex-wrap items-center gap-2 border-t border-line px-3 py-3">
              <span className="text-xs text-muted">{t('overview.quick')}:</span>
              {quick.map((q) => (
                <button
                  key={q.cmd}
                  onClick={() => sendCommand(q.cmd)}
                  disabled={status !== 'running'}
                  className="rounded-full border border-line bg-panel-2 px-3 py-1 text-xs hover:border-teal disabled:opacity-40"
                >
                  {q.label}
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      {blockedOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-6">
          <div className="w-full max-w-md rounded-2xl border border-line bg-panel p-6">
            <h2 className="text-lg font-semibold">{t('props.blockedTitle')}</h2>
            <p className="mt-2 text-sm text-muted">{t('props.blockedText')}</p>
            <div className="mt-6 flex justify-end">
              <button
                onClick={() => setBlockedOpen(false)}
                className="rounded-lg bg-teal px-4 py-2 text-sm font-medium text-bg"
              >
                {t('props.ok')}
              </button>
            </div>
          </div>
        </div>
      )}

      {eulaOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-6">
          <div className="w-full max-w-md rounded-2xl border border-line bg-panel p-6">
            <h2 className="text-lg font-semibold">{t('console.eulaTitle')}</h2>
            <p className="mt-2 text-sm text-muted">{t('console.eulaText')}</p>
            <a
              href="https://aka.ms/MinecraftEULA"
              target="_blank"
              rel="noreferrer"
              className="mt-3 inline-block text-sm text-teal underline"
            >
              {t('console.eulaLink')}
            </a>
            <label className="mt-4 flex cursor-pointer items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={eulaChecked}
                onChange={(e) => setEulaChecked(e.target.checked)}
                className="accent-teal"
              />
              {t('console.eulaCheck')}
            </label>
            <div className="mt-6 flex justify-end gap-2">
              <button
                onClick={() => setEulaOpen(false)}
                className="rounded-lg border border-line px-4 py-2 text-sm text-muted"
              >
                {t('wizard.cancel')}
              </button>
              <button
                onClick={acceptEula}
                disabled={!eulaChecked}
                className="rounded-lg bg-teal px-4 py-2 text-sm font-medium text-bg disabled:opacity-40"
              >
                {t('console.eulaAccept')}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
