import { useCallback, useEffect, useState } from 'react'
import type { FormEvent, JSX } from 'react'
import { useI18n } from '../i18n/I18nProvider'

interface Props {
  server: ServerConfig
  status: ServerStatus
}

export default function WorldManagerTab({ server, status }: Props): JSX.Element {
  const { t } = useI18n()
  const [worldData, setWorldData] = useState<WorldList | null>(null)
  const [worldName, setWorldName] = useState('')
  const [seed, setSeed] = useState('')
  const [worldType, setWorldType] = useState('minecraft:normal')
  const [structures, setStructures] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const editable = status === 'stopped' && server.installed

  const refresh = useCallback(async () => {
    try {
      const data = await window.api.worlds.list(server.id)
      setWorldData(data)
      setSeed(data.settings.seed)
      setWorldType(data.settings.type)
      setStructures(data.settings.structures)
      setError('')
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason))
    }
  }, [server.id])

  useEffect(() => {
    let active = true
    window.api.worlds
      .list(server.id)
      .then((data) => {
        if (!active) return
        setWorldData(data)
        setSeed(data.settings.seed)
        setWorldType(data.settings.type)
        setStructures(data.settings.structures)
        setError('')
      })
      .catch((reason: unknown) => {
        if (active) setError(reason instanceof Error ? reason.message : String(reason))
      })
    return () => {
      active = false
    }
  }, [server.id])

  async function perform(action: () => Promise<unknown>, message: string): Promise<boolean> {
    setBusy(true)
    setError('')
    setNotice('')
    try {
      await action()
      setNotice(message)
      await refresh()
      return true
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason))
      return false
    } finally {
      setBusy(false)
    }
  }

  async function createWorld(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault()
    if (!worldName.trim()) return
    const created = await perform(
      () =>
        window.api.worlds.add(server.id, worldName.trim(), {
          seed,
          type: worldType,
          structures
        }),
      t('worlds.created')
    )
    if (created) setWorldName('')
  }

  async function addDatapack(): Promise<void> {
    setBusy(true)
    setError('')
    setNotice('')
    try {
      const result = await window.api.worlds.addDatapack(server.id)
      if (result.error === 'cancelled') return
      setNotice(t('worlds.datapackAdded'))
      await refresh()
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="mt-6 min-h-0 flex-1 space-y-4 overflow-y-auto">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold">{t('worlds.title')}</h2>
          <p className="mt-1 text-xs text-muted">
            {worldData
              ? t('worlds.active').replace('{name}', worldData.active)
              : t('props.loading')}
          </p>
        </div>
        <button
          onClick={() => void refresh()}
          className="rounded-lg border border-line px-3 py-2 text-xs"
        >
          {t('worlds.refresh')}
        </button>
      </div>
      {!editable && (
        <div className="rounded-lg border border-amber/40 bg-amber/10 px-3 py-2 text-xs text-amber">
          {t('worlds.stopHint')}
        </div>
      )}
      {error && (
        <div className="rounded-lg bg-red-500/10 px-3 py-2 text-xs text-red-300">{error}</div>
      )}
      {notice && <div className="rounded-lg bg-teal/10 px-3 py-2 text-xs text-teal">{notice}</div>}

      <section className="rounded-xl border border-line bg-panel p-4">
        <div className="mb-3 flex items-center justify-between gap-3">
          <h3 className="text-sm font-medium">{t('worlds.worldList')}</h3>
          <button
            onClick={() => {
              if (!window.confirm(t('worlds.confirmReset'))) return
              void perform(() => window.api.worlds.reset(server.id), t('worlds.reset'))
            }}
            disabled={!editable || busy || !worldData?.worlds.includes(worldData.active)}
            className="rounded-lg border border-line px-3 py-2 text-xs disabled:opacity-40"
          >
            {t('worlds.resetCurrent')}
          </button>
        </div>
        {!worldData ? (
          <p className="text-xs text-muted">{t('props.loading')}</p>
        ) : worldData.worlds.length === 0 ? (
          <p className="text-xs text-muted">{t('worlds.noWorlds')}</p>
        ) : (
          <div className="space-y-2">
            {worldData.worlds.map((world) => (
              <div key={world} className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <span className="text-sm">{world}</span>
                  {world === worldData.active && (
                    <span className="ml-2 text-xs text-teal">{t('worlds.current')}</span>
                  )}
                </div>
                <div className="flex gap-2">
                  {world !== worldData.active && (
                    <>
                      <button
                        onClick={() =>
                          void perform(
                            () => window.api.worlds.select(server.id, world),
                            t('worlds.selected')
                          )
                        }
                        disabled={!editable || busy}
                        className="rounded-md border border-line px-2 py-1 text-xs disabled:opacity-40"
                      >
                        {t('worlds.select')}
                      </button>
                      <button
                        onClick={() => {
                          if (!window.confirm(t('worlds.confirmDelete').replace('{name}', world)))
                            return
                          void perform(
                            () => window.api.worlds.remove(server.id, world),
                            t('worlds.deleted')
                          )
                        }}
                        disabled={!editable || busy}
                        className="rounded-md border border-line px-2 py-1 text-xs text-red-300 disabled:opacity-40"
                      >
                        {t('worlds.delete')}
                      </button>
                    </>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      <section className="rounded-xl border border-line bg-panel p-4">
        <h3 className="mb-3 text-sm font-medium">{t('worlds.createWorld')}</h3>
        <form className="grid gap-3 md:grid-cols-2" onSubmit={(event) => void createWorld(event)}>
          <label className="text-xs text-muted">
            {t('worlds.name')}
            <input
              value={worldName}
              onChange={(event) => setWorldName(event.target.value)}
              maxLength={64}
              className="mt-1 w-full rounded-lg border border-line bg-panel-2 px-3 py-2 text-sm text-text outline-none focus:border-teal"
            />
          </label>
          <label className="text-xs text-muted">
            {t('worlds.seed')}
            <input
              value={seed}
              onChange={(event) => setSeed(event.target.value)}
              maxLength={128}
              className="mt-1 w-full rounded-lg border border-line bg-panel-2 px-3 py-2 text-sm text-text outline-none focus:border-teal"
            />
          </label>
          <label className="text-xs text-muted">
            {t('worlds.type')}
            <select
              value={worldType}
              onChange={(event) => setWorldType(event.target.value)}
              className="mt-1 w-full rounded-lg border border-line bg-panel-2 px-3 py-2 text-sm text-text"
            >
              {[
                'minecraft:normal',
                'minecraft:flat',
                'minecraft:large_biomes',
                'minecraft:amplified'
              ].map((type) => (
                <option key={type} value={type}>
                  {type}
                </option>
              ))}
            </select>
          </label>
          <label className="flex items-center gap-2 text-xs text-muted">
            <input
              type="checkbox"
              checked={structures}
              onChange={(event) => setStructures(event.target.checked)}
              className="accent-teal"
            />
            {t('worlds.structures')}
          </label>
          <button
            type="submit"
            disabled={!editable || busy || !worldName.trim()}
            className="w-fit rounded-lg bg-teal px-3 py-2 text-xs font-medium text-bg disabled:opacity-40"
          >
            {t('worlds.create')}
          </button>
        </form>
        <p className="mt-2 text-xs text-muted">{t('worlds.createHint')}</p>
      </section>

      <section className="rounded-xl border border-line bg-panel p-4">
        <div className="mb-3 flex items-center justify-between gap-3">
          <h3 className="text-sm font-medium">{t('worlds.datapacks')}</h3>
          <button
            onClick={() => void addDatapack()}
            disabled={!editable || busy}
            className="rounded-lg border border-line px-3 py-2 text-xs disabled:opacity-40"
          >
            {t('worlds.addDatapack')}
          </button>
        </div>
        {!worldData || worldData.datapacks.length === 0 ? (
          <p className="text-xs text-muted">{t('worlds.noDatapacks')}</p>
        ) : (
          <div className="space-y-2">
            {worldData.datapacks.map((pack) => (
              <div key={pack} className="flex items-center justify-between gap-2">
                <span className="break-all text-sm">{pack}</span>
                <button
                  onClick={() => {
                    if (!window.confirm(t('worlds.confirmDelete').replace('{name}', pack))) return
                    void perform(
                      () => window.api.worlds.removeDatapack(server.id, pack),
                      t('worlds.datapackRemoved')
                    )
                  }}
                  disabled={!editable || busy}
                  className="rounded-md border border-line px-2 py-1 text-xs text-red-300 disabled:opacity-40"
                >
                  {t('worlds.delete')}
                </button>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  )
}
