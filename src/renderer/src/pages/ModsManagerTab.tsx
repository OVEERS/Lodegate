import { useCallback, useEffect, useState } from 'react'
import type { FormEvent, JSX } from 'react'
import { useI18n } from '../i18n/I18nProvider'

interface Props {
  server: ServerConfig
  status: ServerStatus
}

export default function ModsManagerTab({ server, status }: Props): JSX.Element {
  const { t } = useI18n()
  const [entries, setEntries] = useState<ManagedMod[]>([])
  const [query, setQuery] = useState('')
  const [results, setResults] = useState<ModrinthProject[]>([])
  const [selectedProject, setSelectedProject] = useState<ModrinthProject | null>(null)
  const [versions, setVersions] = useState<ModrinthVersion[]>([])
  const [analysisError, setAnalysisError] = useState('')
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [busy, setBusy] = useState(false)
  const stopped = status === 'stopped' && server.installed
  const supportsCatalog = server.core !== 'vanilla'

  const refresh = useCallback(async () => {
    try {
      const result = await window.api.mods.list(server.id)
      setEntries(result.entries)
      setAnalysisError(result.analysisError ?? '')
      setError('')
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason))
    }
  }, [server.id])

  useEffect(() => {
    let active = true
    window.api.mods
      .list(server.id)
      .then((result) => {
        if (!active) return
        setEntries(result.entries)
        setAnalysisError(result.analysisError ?? '')
        setError('')
      })
      .catch((reason: unknown) => {
        if (active) setError(reason instanceof Error ? reason.message : String(reason))
      })
    return () => {
      active = false
    }
  }, [server.id])

  async function search(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault()
    setBusy(true)
    setError('')
    setNotice('')
    setSelectedProject(null)
    setVersions([])
    try {
      const result = await window.api.mods.search(server.id, query)
      setResults(result.hits)
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason))
    } finally {
      setBusy(false)
    }
  }

  async function chooseProject(project: ModrinthProject): Promise<void> {
    setSelectedProject(project)
    setVersions([])
    setBusy(true)
    setError('')
    try {
      setVersions(await window.api.mods.versions(server.id, project.project_id))
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason))
    } finally {
      setBusy(false)
    }
  }

  async function install(versionId: string): Promise<void> {
    setBusy(true)
    setError('')
    setNotice('')
    try {
      const result = await window.api.mods.install(server.id, versionId)
      setNotice(
        result.installed.length
          ? t('mods.installedCount').replace('{count}', String(result.installed.length))
          : t('mods.alreadyInstalled')
      )
      if (result.dependencies) {
        setNotice(
          (current) =>
            `${current} ${t('mods.dependencies').replace('{count}', String(result.dependencies))}`
        )
      }
      await refresh()
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason))
    } finally {
      setBusy(false)
    }
  }

  async function toggle(entry: ManagedMod): Promise<void> {
    setBusy(true)
    setError('')
    setNotice('')
    try {
      await window.api.mods.toggle(server.id, entry.name, !entry.enabled)
      setNotice(t(entry.enabled ? 'mods.disabled' : 'mods.enabled'))
      await refresh()
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason))
    } finally {
      setBusy(false)
    }
  }

  async function packAction(
    action: 'importPack' | 'exportMrpack' | 'exportServerPack'
  ): Promise<void> {
    setBusy(true)
    setError('')
    setNotice('')
    try {
      if (action === 'importPack') {
        const result = await window.api.mods.importPack(server.id)
        if (result.cancelled) return
        setNotice(t('mods.packImported').replace('{count}', String(result.files ?? 0)))
        await refresh()
      } else {
        const result =
          action === 'exportMrpack'
            ? await window.api.mods.exportMrpack(server.id)
            : await window.api.mods.exportServerPack(server.id)
        if (result.cancelled) return
        setNotice(t('mods.packExported').replace('{path}', result.path ?? ''))
      }
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason))
    } finally {
      setBusy(false)
    }
  }

  const supportText = (support: ModClientSupport): string => {
    if (support === 'client-only') return t('mods.clientOnly')
    if (support === 'server-compatible') return t('mods.serverCompatible')
    return t('mods.unknownSupport')
  }

  return (
    <div className="mt-6 min-h-0 flex-1 space-y-4 overflow-y-auto">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold">{t('mods.title')}</h2>
          <p className="mt-1 text-xs text-muted">
            {t('mods.compatibility').replace('{version}', server.mcVersion)}
          </p>
        </div>
        <button
          onClick={() => void refresh()}
          className="rounded-lg border border-line px-3 py-2 text-xs"
        >
          {t('mods.refresh')}
        </button>
      </div>
      {!stopped && (
        <div className="rounded-lg border border-amber/40 bg-amber/10 px-3 py-2 text-xs text-amber">
          {t('mods.stopHint')}
        </div>
      )}
      {error && (
        <div className="rounded-lg bg-red-500/10 px-3 py-2 text-xs text-red-300">{error}</div>
      )}
      {notice && (
        <div className="break-all rounded-lg bg-teal/10 px-3 py-2 text-xs text-teal">{notice}</div>
      )}
      {analysisError && (
        <div className="rounded-lg border border-amber/40 bg-amber/10 px-3 py-2 text-xs text-amber">
          {t('mods.analysisError')}: {analysisError}
        </div>
      )}

      <section className="rounded-xl border border-line bg-panel p-4">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
          <h3 className="text-sm font-medium">{t('mods.installedTitle')}</h3>
          <div className="flex flex-wrap gap-2">
            <button
              onClick={() => void packAction('importPack')}
              disabled={!stopped || busy}
              className="rounded-lg border border-line px-3 py-2 text-xs disabled:opacity-40"
            >
              {t('mods.importPack')}
            </button>
            {['fabric', 'forge', 'neoforge'].includes(server.core) && (
              <button
                onClick={() => void packAction('exportMrpack')}
                disabled={!stopped || busy}
                className="rounded-lg border border-line px-3 py-2 text-xs disabled:opacity-40"
              >
                {t('mods.exportMrpack')}
              </button>
            )}
            <button
              onClick={() => void packAction('exportServerPack')}
              disabled={!stopped || busy}
              className="rounded-lg border border-line px-3 py-2 text-xs disabled:opacity-40"
            >
              {t('mods.exportServerPack')}
            </button>
          </div>
        </div>
        {entries.length === 0 ? (
          <p className="text-xs text-muted">{t('mods.empty')}</p>
        ) : (
          <div className="space-y-2">
            {entries.map((entry) => (
              <div
                key={`${entry.name}-${entry.sha1}`}
                className="flex flex-wrap items-center justify-between gap-3 border-t border-line pt-2"
              >
                <div className="min-w-0">
                  <div className="break-all text-sm">
                    {entry.name}
                    {!entry.enabled && (
                      <span className="ml-2 text-xs text-muted">({t('mods.disabled')})</span>
                    )}
                  </div>
                  <div
                    className={`mt-1 text-xs ${entry.clientSupport === 'client-only' ? 'text-amber' : 'text-muted'}`}
                  >
                    {supportText(entry.clientSupport)}
                  </div>
                </div>
                <button
                  onClick={() => void toggle(entry)}
                  disabled={!stopped || busy}
                  className="rounded-md border border-line px-2 py-1 text-xs disabled:opacity-40"
                >
                  {t(entry.enabled ? 'mods.disable' : 'mods.enable')}
                </button>
              </div>
            ))}
          </div>
        )}
      </section>

      {supportsCatalog && (
        <section className="rounded-xl border border-line bg-panel p-4">
          <h3 className="mb-3 text-sm font-medium">{t('mods.catalog')}</h3>
          <form className="flex gap-2" onSubmit={(event) => void search(event)}>
            <input
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder={t('mods.searchPlaceholder')}
              maxLength={120}
              className="min-w-0 flex-1 rounded-lg border border-line bg-panel-2 px-3 py-2 text-sm outline-none focus:border-teal"
            />
            <button
              type="submit"
              disabled={busy}
              className="rounded-lg bg-teal px-3 py-2 text-xs font-medium text-bg disabled:opacity-40"
            >
              {t('mods.search')}
            </button>
          </form>
          <div className="mt-3 space-y-2">
            {results.map((project) => (
              <div key={project.project_id} className="rounded-lg border border-line p-3">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="font-medium">{project.title}</div>
                    <p className="mt-1 line-clamp-2 text-xs text-muted">{project.description}</p>
                    <div className="mt-2 text-xs text-muted">
                      {t('mods.downloads').replace('{count}', project.downloads.toLocaleString())}
                    </div>
                  </div>
                  <button
                    onClick={() => void chooseProject(project)}
                    disabled={!stopped || busy}
                    className="rounded-md border border-line px-2 py-1 text-xs disabled:opacity-40"
                  >
                    {t('mods.versions')}
                  </button>
                </div>
                {selectedProject?.project_id === project.project_id && (
                  <div className="mt-3 border-t border-line pt-3">
                    {versions.length === 0 ? (
                      <p className="text-xs text-muted">
                        {busy ? t('mods.loadingVersions') : t('mods.noVersions')}
                      </p>
                    ) : (
                      <div className="space-y-2">
                        {versions.map((version) => (
                          <div
                            key={version.id}
                            className="flex flex-wrap items-center justify-between gap-2"
                          >
                            <span className="text-xs">
                              {version.version_number} · {version.loaders.join(', ')}
                            </span>
                            <button
                              onClick={() => void install(version.id)}
                              disabled={!stopped || busy}
                              className="rounded-md bg-teal px-2 py-1 text-xs font-medium text-bg disabled:opacity-40"
                            >
                              {t('mods.install')}
                            </button>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </div>
            ))}
            {results.length === 0 && <p className="text-xs text-muted">{t('mods.searchHint')}</p>}
          </div>
        </section>
      )}
    </div>
  )
}
