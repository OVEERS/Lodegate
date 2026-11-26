import { useCallback, useEffect, useState } from 'react'
import type { FormEvent, JSX } from 'react'
import { useI18n } from '../i18n/I18nProvider'

interface Props {
  server: ServerConfig
  status: ServerStatus
  kind: 'mod' | 'plugin'
}

function ProjectIcon({
  src,
  title,
  size = 'small'
}: {
  src?: string | null
  title: string
  size?: 'small' | 'large'
}): JSX.Element {
  const [failed, setFailed] = useState(false)
  const sizeClass = size === 'large' ? 'h-12 w-12 text-lg' : 'h-10 w-10 text-sm'
  if (!src || failed) {
    return (
      <div
        aria-hidden="true"
        className={`flex shrink-0 items-center justify-center rounded-xl bg-panel-2 font-semibold text-teal ${sizeClass}`}
      >
        {title.trim().charAt(0).toUpperCase() || '•'}
      </div>
    )
  }
  return (
    <img
      src={src}
      alt=""
      loading="lazy"
      referrerPolicy="no-referrer"
      onError={() => setFailed(true)}
      className={`shrink-0 rounded-xl bg-panel-2 object-cover ${sizeClass}`}
    />
  )
}

export default function ModsManagerTab({ server, status, kind }: Props): JSX.Element {
  const { t } = useI18n()
  const [entries, setEntries] = useState<ManagedMod[]>([])
  const [section, setSection] = useState<'installed' | 'catalog'>('installed')
  const [installedQuery, setInstalledQuery] = useState('')
  const [query, setQuery] = useState('')
  const [results, setResults] = useState<ModrinthProject[]>([])
  const [selectedProject, setSelectedProject] = useState<ModrinthProject | null>(null)
  const [versions, setVersions] = useState<ModrinthVersion[]>([])
  const [loadingProjectId, setLoadingProjectId] = useState<string | null>(null)
  const [installingVersionId, setInstallingVersionId] = useState<string | null>(null)
  const [hasSearched, setHasSearched] = useState(false)
  const [analysisError, setAnalysisError] = useState('')
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [busy, setBusy] = useState(false)
  const stopped = status === 'stopped' && server.installed
  const activeCount = entries.filter((entry) => entry.enabled).length
  const filteredEntries = entries.filter((entry) =>
    entry.name.toLowerCase().includes(installedQuery.trim().toLowerCase())
  )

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
    setHasSearched(true)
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
    if (selectedProject?.project_id === project.project_id) {
      setSelectedProject(null)
      setVersions([])
      return
    }
    setSelectedProject(project)
    setVersions([])
    setLoadingProjectId(project.project_id)
    setBusy(true)
    setError('')
    try {
      setVersions(await window.api.mods.versions(server.id, project.project_id))
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason))
    } finally {
      setLoadingProjectId(null)
      setBusy(false)
    }
  }

  async function install(versionId: string): Promise<void> {
    setInstallingVersionId(versionId)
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
      setInstallingVersionId(null)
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
          <h2 className="text-lg font-semibold">
            {kind === 'mod' ? t('mods.modTitle') : t('mods.pluginTitle')}
          </h2>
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

      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-line bg-panel p-3">
        <div className="flex gap-1">
          <button
            onClick={() => setSection('installed')}
            className={`rounded-lg px-3 py-2 text-xs transition-colors ${
              section === 'installed' ? 'bg-teal text-bg' : 'text-muted hover:text-text'
            }`}
          >
            {t('mods.installedTab')} <span className="ml-1 opacity-70">{entries.length}</span>
          </button>
          <button
            onClick={() => setSection('catalog')}
            className={`rounded-lg px-3 py-2 text-xs transition-colors ${
              section === 'catalog' ? 'bg-teal text-bg' : 'text-muted hover:text-text'
            }`}
          >
            {t('mods.catalogTab')}
          </button>
        </div>
        <div className="flex gap-2 text-xs text-muted">
          <span className="rounded-full bg-panel-2 px-2.5 py-1">
            {t('mods.activeCount').replace('{count}', String(activeCount))}
          </span>
          <span className="rounded-full bg-panel-2 px-2.5 py-1">
            {t('mods.versionTag').replace('{version}', server.mcVersion)}
          </span>
        </div>
      </div>

      {section === 'installed' && (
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
          {entries.length > 0 && (
            <label className="mb-3 block">
              <span className="sr-only">{t('mods.filterInstalled')}</span>
              <input
                value={installedQuery}
                onChange={(event) => setInstalledQuery(event.target.value)}
                placeholder={t('mods.filterInstalled')}
                className="w-full rounded-lg border border-line bg-panel-2 px-3 py-2 text-sm outline-none focus:border-teal"
              />
            </label>
          )}
          {entries.length === 0 ? (
            <div className="rounded-xl border border-dashed border-line px-4 py-10 text-center">
              <div className="text-sm font-medium">{t('mods.empty')}</div>
              <p className="mt-1 text-xs text-muted">{t('mods.emptyHint')}</p>
            </div>
          ) : filteredEntries.length === 0 ? (
            <p className="py-6 text-center text-xs text-muted">{t('mods.noMatches')}</p>
          ) : (
            <div className="space-y-2">
              {filteredEntries.map((entry) => (
                <div
                  key={`${entry.name}-${entry.sha1}`}
                  className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-line bg-panel-2/50 p-3"
                >
                  <div className="flex min-w-0 items-center gap-3">
                    <ProjectIcon
                      key={entry.iconUrl ?? entry.name}
                      src={entry.iconUrl}
                      title={entry.name}
                    />
                    <div className="min-w-0">
                      <div className="break-all text-sm font-medium">{entry.name}</div>
                      <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-muted">
                        <span
                          className={`rounded-full px-2 py-0.5 ${entry.enabled ? 'bg-teal/10 text-teal' : 'bg-panel-2 text-muted'}`}
                        >
                          {t(entry.enabled ? 'mods.enabled' : 'mods.disabled')}
                        </span>
                        {kind === 'mod' && (
                          <span
                            className={
                              entry.clientSupport === 'client-only' ? 'text-amber' : 'text-muted'
                            }
                          >
                            {supportText(entry.clientSupport)}
                          </span>
                        )}
                      </div>
                    </div>
                  </div>
                  <button
                    onClick={() => void toggle(entry)}
                    disabled={!stopped || busy}
                    className="rounded-lg border border-line px-3 py-2 text-xs transition-colors hover:border-teal disabled:opacity-40"
                  >
                    {t(entry.enabled ? 'mods.disable' : 'mods.enable')}
                  </button>
                </div>
              ))}
            </div>
          )}
        </section>
      )}

      {section === 'catalog' && (
        <section className="rounded-xl border border-line bg-panel p-4">
          <div className="mb-3">
            <h3 className="text-sm font-medium">{t('mods.catalog')}</h3>
            <p className="mt-1 text-xs text-muted">{t('mods.catalogHint')}</p>
          </div>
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
              className="flex min-w-24 items-center justify-center gap-2 rounded-lg bg-teal px-3 py-2 text-xs font-medium text-bg disabled:opacity-40"
            >
              {busy && !loadingProjectId && !installingVersionId ? (
                <span className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-current border-r-transparent" />
              ) : null}
              {t('mods.search')}
            </button>
          </form>
          <div className="mt-4 grid gap-3 lg:grid-cols-2">
            {results.map((project) => (
              <article
                key={project.project_id}
                className="flex min-w-0 flex-col rounded-xl border border-line bg-panel-2/50 p-4 transition-colors hover:border-line/80"
              >
                <div className="flex min-w-0 items-start gap-3">
                  <ProjectIcon
                    key={project.icon_url ?? project.project_id}
                    src={project.icon_url}
                    title={project.title}
                    size="large"
                  />
                  <div className="min-w-0 flex-1">
                    <h4 className="truncate text-sm font-semibold">{project.title}</h4>
                    <p className="mt-1 line-clamp-3 text-xs leading-5 text-muted">
                      {project.description || t('mods.noDescription')}
                    </p>
                    <div className="mt-2 text-[11px] text-muted">
                      {t('mods.downloads').replace('{count}', project.downloads.toLocaleString())}
                    </div>
                  </div>
                </div>
                <button
                  onClick={() => void chooseProject(project)}
                  disabled={!stopped || busy}
                  className="mt-4 flex w-full items-center justify-center gap-2 rounded-lg border border-line px-3 py-2 text-xs transition-colors hover:border-teal disabled:opacity-40"
                >
                  {loadingProjectId === project.project_id && (
                    <span className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-current border-r-transparent" />
                  )}
                  {selectedProject?.project_id === project.project_id
                    ? t('mods.hideVersions')
                    : t('mods.versions')}
                </button>
                {selectedProject?.project_id === project.project_id && (
                  <div className="mt-3 space-y-2 border-t border-line pt-3">
                    {versions.length === 0 ? (
                      <p className="text-xs text-muted">
                        {loadingProjectId === project.project_id
                          ? t('mods.loadingVersions')
                          : t('mods.noVersions')}
                      </p>
                    ) : (
                      versions.map((version) => (
                        <div
                          key={version.id}
                          className="flex flex-wrap items-center justify-between gap-3 rounded-lg bg-panel p-2.5"
                        >
                          <div className="min-w-0">
                            <div className="text-xs font-medium">{version.version_number}</div>
                            <div className="mt-1 text-[11px] text-muted">
                              {version.game_versions.join(', ')} · {version.loaders.join(', ')}
                            </div>
                          </div>
                          <button
                            onClick={() => void install(version.id)}
                            disabled={!stopped || busy}
                            className="flex min-w-24 items-center justify-center gap-2 rounded-lg bg-teal px-3 py-2 text-xs font-medium text-bg disabled:opacity-40"
                          >
                            {installingVersionId === version.id && (
                              <span className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-current border-r-transparent" />
                            )}
                            {installingVersionId === version.id
                              ? t('mods.installing')
                              : t('mods.install')}
                          </button>
                        </div>
                      ))
                    )}
                  </div>
                )}
              </article>
            ))}
            {results.length === 0 && (
              <p className="col-span-full rounded-xl border border-dashed border-line px-4 py-10 text-center text-xs text-muted">
                {hasSearched ? t('mods.noResults') : t('mods.searchHint')}
              </p>
            )}
          </div>
        </section>
      )}
    </div>
  )
}
