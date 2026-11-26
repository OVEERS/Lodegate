import { useEffect, useState } from 'react'
import { useI18n } from '../i18n/I18nProvider'
import CreateServerWizard from '../components/CreateServerWizard'
import ServerImportWizard from '../components/ServerImportWizard'
import ServerView from './ServerView'

function formatMb(bytes: number): string {
  return (bytes / 1024 / 1024).toFixed(1) + ' MB'
}

function isBusy(p: InstallProgress | undefined): boolean {
  return (
    !!p &&
    (p.stage === 'preparing' || p.stage === 'downloading' || p.stage === 'java' || p.stage === 'core')
  )
}

export default function ServersPage() {
  const { t } = useI18n()
  const [servers, setServers] = useState<ServerConfig[]>([])
  const [wizardOpen, setWizardOpen] = useState(false)
  const [importOpen, setImportOpen] = useState(false)
  const [removeTarget, setRemoveTarget] = useState<ServerConfig | null>(null)
  const [deleteFiles, setDeleteFiles] = useState(false)
  const [removeError, setRemoveError] = useState('')
  const [progress, setProgress] = useState<Record<string, InstallProgress>>({})
  const [statuses, setStatuses] = useState<Record<string, ServerStatus>>({})
  const [openId, setOpenId] = useState<string | null>(null)

  async function loadServers(): Promise<{
    servers: ServerConfig[]
    statuses: Record<string, ServerStatus>
  }> {
    const list = await window.api.servers.list()
    const states = await Promise.all(
      list.map(async (server) => ({
        id: server.id,
        status: (await window.api.runner.state(server.id)).status
      }))
    )
    return {
      servers: list,
      statuses: Object.fromEntries(states.map((state) => [state.id, state.status]))
    }
  }

  async function reload(): Promise<void> {
    const state = await loadServers()
    setServers(state.servers)
    setStatuses(state.statuses)
  }

  useEffect(() => {
    let active = true
    loadServers()
      .then((state) => {
        if (!active) return
        setServers(state.servers)
        setStatuses(state.statuses)
      })
      .catch((e) => console.error('Не удалось загрузить список серверов', e))
    const unsubscribeStatus = window.api.runner.onStatus(({ id, status }) => {
      setStatuses((prev) => ({ ...prev, [id]: status }))
    })
    if (!window.api.install) {
      console.error('window.api.install не найден: preload не обновился, перезапусти npm run dev')
      return () => {
        active = false
        unsubscribeStatus()
      }
    }
    const unsubscribeProgress = window.api.install.onProgress((p) => {
      setProgress((prev) => ({ ...prev, [p.id]: p }))
      if (p.stage === 'done') reload()
    })
    return () => {
      active = false
      unsubscribeProgress()
      unsubscribeStatus()
    }
  }, [])

  async function install(id: string): Promise<void> {
    setProgress((prev) => ({
      ...prev,
      [id]: { id, stage: 'preparing', received: 0, total: 0 }
    }))
    await window.api.install.start(id)
  }

  async function remove(): Promise<void> {
    if (!removeTarget) return
    setRemoveError('')
    try {
      setServers(await window.api.servers.remove(removeTarget.id, deleteFiles))
      setRemoveTarget(null)
      setDeleteFiles(false)
    } catch (e) {
      setRemoveError(e instanceof Error ? e.message : String(e))
    }
  }

  function renderStatus(s: ServerConfig) {
    const p = progress[s.id]

    if (p && isBusy(p)) {
      const percent = p.total > 0 ? Math.round((p.received / p.total) * 100) : 0
      const indeterminate = p.stage === 'preparing' || p.stage === 'java' || p.stage === 'core'
      return (
        <div className="mt-3">
          <div className="flex justify-between text-xs text-muted">
            <span>
              {p.stage === 'preparing'
                ? t('servers.preparing')
                : p.stage === 'java'
                  ? t('servers.installingJava')
                  : p.stage === 'core'
                    ? t('servers.installingCore')
                    : t('servers.downloading')}
            </span>
            {p.stage === 'downloading' && (
              <span>
                {formatMb(p.received)} / {formatMb(p.total)} · {percent}%
              </span>
            )}
          </div>
          <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-line">
            <div
              className={'h-full bg-teal transition-all ' + (indeterminate ? 'animate-pulse' : '')}
              style={{ width: indeterminate ? '100%' : percent + '%' }}
            />
          </div>
        </div>
      )
    }

    if (p?.stage === 'error') {
      return (
        <div className="mt-2 text-xs text-amber">
          {t('servers.installError')}: {p.message}
        </div>
      )
    }
    return null
  }

  const opened = servers.find((s) => s.id === openId)
  if (opened) {
    return (
      <ServerView
        server={opened}
        onBack={() => {
          setOpenId(null)
          reload()
        }}
      />
    )
  }

  return (
    <div className="flex h-full flex-col p-8">
      <div className="flex items-start justify-between">
        <div>
          <h1 className="text-2xl font-semibold">{t('servers.title')}</h1>
          <p className="mt-2 text-sm text-muted">{t('servers.description')}</p>
        </div>
        <div className="flex gap-2">
          <button
            onClick={() => setImportOpen(true)}
            className="rounded-lg border border-line px-4 py-2 text-sm font-medium hover:border-teal"
          >
            {t('import.action')}
          </button>
          <button
            onClick={() => setWizardOpen(true)}
            className="rounded-lg bg-teal px-4 py-2 text-sm font-medium text-bg hover:opacity-90"
          >
            {t('servers.create')}
          </button>
        </div>
      </div>

      {servers.length === 0 ? (
        <div className="mt-8 flex flex-1 flex-col items-center justify-center rounded-xl border border-dashed border-line text-muted">
          <div className="text-base text-text">{t('servers.empty')}</div>
          <div className="mt-1 text-sm">{t('servers.emptyHint')}</div>
        </div>
      ) : (
        <div className="mt-8 flex flex-col gap-3">
          {servers.map((s) => {
            const busy = isBusy(progress[s.id])
            const status = statuses[s.id] ?? 'stopped'
            return (
              <div key={s.id} className="rounded-xl border border-line bg-panel p-4">
                <div className="flex items-center justify-between gap-4">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="text-sm font-medium">{s.name}</span>
                      <span
                        className={
                          'rounded px-1.5 py-0.5 text-[10px] ' +
                          (s.installed ? 'bg-teal/15 text-teal' : 'bg-amber/15 text-amber')
                        }
                      >
                        {s.installed ? t('servers.installed') : t('servers.notInstalled')}
                      </span>
                      <span className="flex items-center gap-1 text-[10px] text-muted">
                        <span
                          className={
                            'h-1.5 w-1.5 rounded-full ' +
                            (status === 'running' ? 'bg-teal' : 'bg-muted')
                          }
                        />
                        {t('console.status_' + status)}
                      </span>
                    </div>
                    <div className="mt-1 text-xs text-muted">
                      {s.core} · {s.mcVersion} · {s.maxRamMb / 1024} GB
                    </div>
                    <div className="mt-0.5 truncate text-xs text-muted">{s.dir}</div>
                  </div>
                  <div className="flex shrink-0 gap-2">
                    {s.installed && (
                      <button
                        onClick={() => setOpenId(s.id)}
                        className="rounded-lg bg-teal px-3 py-1.5 text-xs font-medium text-bg"
                      >
                        {t('console.open')}
                      </button>
                    )}
                    {!s.installed && !busy && (
                      <button
                        onClick={() => install(s.id)}
                        className="rounded-lg bg-teal px-3 py-1.5 text-xs font-medium text-bg"
                      >
                        {t('servers.install')}
                      </button>
                    )}
                    <button
                      onClick={() => {
                        setRemoveTarget(s)
                        setRemoveError('')
                      }}
                      disabled={busy || status !== 'stopped'}
                      className="rounded-lg border border-line px-3 py-1.5 text-xs text-muted hover:text-text disabled:opacity-40"
                    >
                      {t('servers.remove')}
                    </button>
                  </div>
                </div>
                {renderStatus(s)}
              </div>
            )
          })}
        </div>
      )}

      {wizardOpen && (
        <CreateServerWizard
          onClose={() => setWizardOpen(false)}
          onCreated={(id) => {
            setWizardOpen(false)
            reload().then(() => install(id))
          }}
        />
      )}
      {importOpen && (
        <ServerImportWizard
          onClose={() => setImportOpen(false)}
          onImported={() => {
            setImportOpen(false)
            reload()
          }}
        />
      )}
      {removeTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-6">
          <div className="w-full max-w-md rounded-2xl border border-line bg-panel p-6">
            <h2 className="text-lg font-semibold">{t('removeServer.title')}</h2>
            <p className="mt-2 text-sm text-muted">{t('removeServer.text')}</p>
            <label className="mt-4 flex cursor-pointer items-start gap-2 text-sm">
              <input
                type="checkbox"
                checked={deleteFiles}
                onChange={(event) => setDeleteFiles(event.target.checked)}
                className="mt-0.5 accent-teal"
              />
              {t('removeServer.files')}
            </label>
            {removeError && (
              <p className="mt-3 text-sm text-amber">
                {t('removeServer.error')}: {removeError}
              </p>
            )}
            <div className="mt-6 flex justify-end gap-2">
              <button
                onClick={() => setRemoveTarget(null)}
                className="rounded-lg border border-line px-4 py-2 text-sm"
              >
                {t('removeServer.cancel')}
              </button>
              <button
                onClick={remove}
                className="rounded-lg bg-amber px-4 py-2 text-sm font-medium text-bg"
              >
                {t('removeServer.confirm')}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
