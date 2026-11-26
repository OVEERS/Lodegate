import { useCallback, useEffect, useState } from 'react'
import type { JSX } from 'react'
import { useI18n } from '../i18n/I18nProvider'

interface Props {
  server: ServerConfig
  status: ServerStatus
  onlinePlayers: string[]
}

export default function PlayerManagerTab({ server, status, onlinePlayers }: Props): JSX.Element {
  const { t } = useI18n()
  const [lists, setLists] = useState<PlayerLists | null>(null)
  const [name, setName] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const online = status === 'running'

  const refresh = useCallback(async () => {
    try {
      setLists(await window.api.players.list(server.id))
      setError('')
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason))
    }
  }, [server.id])

  useEffect(() => {
    let active = true
    window.api.players
      .list(server.id)
      .then((data) => {
        if (!active) return
        setLists(data)
        setError('')
      })
      .catch((reason: unknown) => {
        if (active) setError(reason instanceof Error ? reason.message : String(reason))
      })
    return () => {
      active = false
    }
  }, [server.id])

  async function act(action: string, playerName?: string): Promise<void> {
    setBusy(true)
    setError('')
    setNotice('')
    try {
      await window.api.players.action(server.id, action, playerName)
      setNotice(t('players.actionSent'))
      await refresh()
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason))
    } finally {
      setBusy(false)
    }
  }

  function playerActions(playerName: string): JSX.Element {
    return (
      <div className="flex flex-wrap gap-2">
        {(['kick', 'ban', 'op', 'deop', 'kill'] as const).map((action) => (
          <button
            key={action}
            onClick={() => void act(action, playerName)}
            disabled={!online || busy}
            className="rounded-md border border-line px-2 py-1 text-xs disabled:opacity-40"
          >
            {t(`players.${action}`)}
          </button>
        ))}
      </div>
    )
  }

  function listCard(
    title: string,
    entries: { uuid: string; name: string }[],
    empty: string,
    action?: string,
    actionLabel?: string
  ): JSX.Element {
    return (
      <section className="rounded-xl border border-line bg-panel p-4">
        <h3 className="mb-3 text-sm font-medium">{title}</h3>
        {entries.length === 0 ? (
          <p className="text-xs text-muted">{empty}</p>
        ) : (
          <div className="space-y-2">
            {entries.map((entry) => (
              <div key={entry.uuid} className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-sm">{entry.name}</span>
                {action && (
                  <button
                    onClick={() => void act(action, entry.name)}
                    disabled={!online || busy}
                    className="rounded-md border border-line px-2 py-1 text-xs disabled:opacity-40"
                  >
                    {actionLabel}
                  </button>
                )}
              </div>
            ))}
          </div>
        )}
      </section>
    )
  }

  return (
    <div className="mt-6 min-h-0 flex-1 space-y-4 overflow-y-auto">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold">{t('players.title')}</h2>
          <p className="mt-1 text-xs text-muted">
            {t('players.onlineCount').replace('{count}', String(onlinePlayers.length))}
          </p>
        </div>
        <button
          onClick={() => void refresh()}
          className="rounded-lg border border-line px-3 py-2 text-xs"
        >
          {t('players.refresh')}
        </button>
      </div>

      {!online && (
        <div className="rounded-lg border border-amber/40 bg-amber/10 px-3 py-2 text-xs text-amber">
          {t('players.startHint')}
        </div>
      )}
      {error && (
        <div className="rounded-lg bg-red-500/10 px-3 py-2 text-xs text-red-300">{error}</div>
      )}
      {notice && <div className="rounded-lg bg-teal/10 px-3 py-2 text-xs text-teal">{notice}</div>}

      <section className="rounded-xl border border-line bg-panel p-4">
        <h3 className="mb-3 text-sm font-medium">{t('players.online')}</h3>
        {onlinePlayers.length === 0 ? (
          <p className="text-xs text-muted">{t('players.noOnline')}</p>
        ) : (
          <div className="space-y-3">
            {onlinePlayers.map((playerName) => (
              <div key={playerName} className="flex flex-wrap items-center justify-between gap-3">
                <span className="text-sm">{playerName}</span>
                {playerActions(playerName)}
              </div>
            ))}
          </div>
        )}
      </section>

      <section className="rounded-xl border border-line bg-panel p-4">
        <h3 className="mb-3 text-sm font-medium">{t('players.whitelist')}</h3>
        <form
          className="mb-3 flex flex-wrap gap-2"
          onSubmit={(event) => {
            event.preventDefault()
            if (name.trim()) {
              void act('whitelistAdd', name.trim())
              setName('')
            }
          }}
        >
          <input
            value={name}
            onChange={(event) => setName(event.target.value)}
            maxLength={16}
            placeholder={t('players.name')}
            className="min-w-40 flex-1 rounded-lg border border-line bg-panel-2 px-3 py-2 text-sm outline-none focus:border-teal"
          />
          <button
            type="submit"
            disabled={!online || busy || !name.trim()}
            className="rounded-lg bg-teal px-3 py-2 text-xs font-medium text-bg disabled:opacity-40"
          >
            {t('players.addWhitelist')}
          </button>
          <button
            type="button"
            onClick={() => void act('whitelistOn')}
            disabled={!online || busy}
            className="rounded-lg border border-line px-3 py-2 text-xs disabled:opacity-40"
          >
            {t('players.whitelistOn')}
          </button>
          <button
            type="button"
            onClick={() => void act('whitelistOff')}
            disabled={!online || busy}
            className="rounded-lg border border-line px-3 py-2 text-xs disabled:opacity-40"
          >
            {t('players.whitelistOff')}
          </button>
        </form>
        {lists ? (
          <div className="space-y-2">
            {lists.whitelist.length ? (
              lists.whitelist.map((entry) => (
                <div key={entry.uuid} className="flex items-center justify-between gap-2">
                  <span className="text-sm">{entry.name}</span>
                  <button
                    onClick={() => void act('whitelistRemove', entry.name)}
                    disabled={!online || busy}
                    className="text-xs text-muted hover:text-text disabled:opacity-40"
                  >
                    {t('players.remove')}
                  </button>
                </div>
              ))
            ) : (
              <p className="text-xs text-muted">{t('players.empty')}</p>
            )}
          </div>
        ) : (
          <p className="text-xs text-muted">{t('props.loading')}</p>
        )}
      </section>

      <div className="grid gap-4 md:grid-cols-2">
        {lists &&
          listCard(
            t('players.operators'),
            lists.operators,
            t('players.empty'),
            'deop',
            t('players.deop')
          )}
        {lists &&
          listCard(
            t('players.bans'),
            lists.bans,
            t('players.empty'),
            'pardon',
            t('players.pardon')
          )}
      </div>

      <section className="rounded-xl border border-line bg-panel p-4">
        <h3 className="mb-3 text-sm font-medium">{t('players.history')}</h3>
        {!lists ? (
          <p className="text-xs text-muted">{t('props.loading')}</p>
        ) : lists.history.length === 0 ? (
          <p className="text-xs text-muted">{t('players.noHistory')}</p>
        ) : (
          <div className="max-h-64 space-y-2 overflow-y-auto">
            {[...lists.history]
              .reverse()
              .slice(0, 100)
              .map((entry, index) => (
                <div
                  key={`${entry.at}-${entry.name}-${index}`}
                  className="flex justify-between gap-3 text-xs"
                >
                  <span>
                    {entry.name} · {t(`players.${entry.action}`)}
                  </span>
                  <time className="shrink-0 text-muted">{new Date(entry.at).toLocaleString()}</time>
                </div>
              ))}
          </div>
        )}
      </section>
    </div>
  )
}
