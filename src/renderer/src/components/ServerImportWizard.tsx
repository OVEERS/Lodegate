import { useState } from 'react'
import { useI18n } from '../i18n/I18nProvider'

const CORES: { id: CoreId; title: string }[] = [
  { id: 'paper', title: 'Paper' },
  { id: 'purpur', title: 'Purpur' },
  { id: 'folia', title: 'Folia' },
  { id: 'vanilla', title: 'Vanilla' },
  { id: 'fabric', title: 'Fabric' },
  { id: 'forge', title: 'Forge' },
  { id: 'neoforge', title: 'NeoForge' },
  { id: 'velocity', title: 'Velocity' }
]

interface Props {
  onClose: () => void
  onImported: () => void
}

export default function ServerImportWizard({ onClose, onImported }: Props): React.JSX.Element {
  const { t } = useI18n()
  const [dir, setDir] = useState('')
  const [name, setName] = useState('')
  const [core, setCore] = useState<CoreId | ''>('')
  const [mcVersion, setMcVersion] = useState('')
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)

  async function pickFolder(): Promise<void> {
    setError('')
    const picked = await window.api.servers.pickFolder()
    if (!picked) return
    setDir(picked)
    try {
      const detected = await window.api.servers.detectImport(picked)
      setName(detected.name)
      if (detected.core) setCore(detected.core)
      if (detected.mcVersion) setMcVersion(detected.mcVersion)
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    }
  }

  async function importServer(): Promise<void> {
    if (!dir || !core || !mcVersion.trim()) return
    setSaving(true)
    setError('')
    try {
      await window.api.servers.importServer({
        dir,
        name: name.trim(),
        core,
        mcVersion: mcVersion.trim()
      })
      onImported()
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
      setSaving(false)
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-6">
      <div className="w-full max-w-xl rounded-2xl border border-line bg-panel">
        <div className="border-b border-line px-6 py-4">
          <h2 className="text-lg font-semibold">{t('import.title')}</h2>
        </div>
        <div className="flex flex-col gap-4 px-6 py-5">
          <div>
            <label className="text-sm font-medium">{t('import.folder')}</label>
            <div className="mt-2 flex gap-2">
              <div className="min-w-0 flex-1 truncate rounded-lg border border-line bg-panel-2 px-3 py-2 text-sm text-muted">
                {dir || t('import.noFolder')}
              </div>
              <button onClick={pickFolder} className="rounded-lg border border-line px-3 py-2 text-sm">
                {t('wizard.choose')}
              </button>
            </div>
          </div>
          <div>
            <label className="text-sm font-medium">{t('wizard.name')}</label>
            <input
              value={name}
              onChange={(event) => setName(event.target.value)}
              className="mt-2 w-full rounded-lg border border-line bg-panel-2 px-3 py-2 text-sm"
            />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="text-sm font-medium">{t('wizard.core')}</label>
              <select
                value={core}
                onChange={(event) => setCore(event.target.value as CoreId | '')}
                className="mt-2 w-full rounded-lg border border-line bg-panel-2 px-3 py-2 text-sm"
              >
                <option value="">{t('import.chooseCore')}</option>
                {CORES.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.title}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="text-sm font-medium">{t('wizard.version')}</label>
              <input
                value={mcVersion}
                onChange={(event) => setMcVersion(event.target.value)}
                placeholder="1.21.1"
                className="mt-2 w-full rounded-lg border border-line bg-panel-2 px-3 py-2 text-sm"
              />
            </div>
          </div>
          {error && <div className="text-sm text-amber">{error}</div>}
        </div>
        <div className="flex justify-between border-t border-line px-6 py-4">
          <button onClick={onClose} className="rounded-lg border border-line px-4 py-2 text-sm">
            {t('wizard.cancel')}
          </button>
          <button
            onClick={importServer}
            disabled={!dir || !core || !mcVersion.trim() || saving}
            className="rounded-lg bg-teal px-4 py-2 text-sm font-medium text-bg disabled:opacity-40"
          >
            {saving ? t('import.importing') : t('import.action')}
          </button>
        </div>
      </div>
    </div>
  )
}
