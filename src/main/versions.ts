import { ipcMain } from 'electron'
import { ALL_CORES } from './types'
import type { ServerCore } from './types'

const USER_AGENT = 'Lodegate/0.0.1 (https://github.com/OVEERS/Lodegate)'

async function getJson<T>(url: string): Promise<T> {
  const res = await fetch(url, { headers: { 'User-Agent': USER_AGENT } })
  if (!res.ok) throw new Error(`HTTP ${res.status} для ${url}`)
  return (await res.json()) as T
}

async function getText(url: string): Promise<string> {
  const res = await fetch(url, { headers: { 'User-Agent': USER_AGENT } })
  if (!res.ok) throw new Error(`HTTP ${res.status} для ${url}`)
  return await res.text()
}

// Кэшируем результаты запросов, чтобы не перегружать API и не ждать слишком долго
const cache = new Map<string, { at: number; data: unknown }>()
const TTL = 10 * 60 * 1000

async function cached<T>(key: string, load: () => Promise<T>): Promise<T> {
  const hit = cache.get(key)
  if (hit && Date.now() - hit.at < TTL) return hit.data as T
  const data = await load()
  cache.set(key, { at: Date.now(), data })
  return data
}

export interface McVersion {
  id: string
  type: 'release' | 'snapshot' | 'old_beta' | 'old_alpha'
  url: string
  releaseTime: string
}

async function getMojangVersions(): Promise<McVersion[]> {
  return cached('mojang', async () => {
    const data = await getJson<{ versions: McVersion[] }>(
      'https://piston-meta.mojang.com/mc/game/version_manifest_v2.json'
    )
    return data.versions
  })
}

// Получает список всех версий для проекта (Paper, Folia, Velocity)
async function fillVersions(project: string): Promise<string[]> {
  return cached('fill:' + project, async () => {
    const data = await getJson<{ versions: Record<string, string[]> }>(
      `https://fill.papermc.io/v3/projects/${project}`
    )
    return Object.values(data.versions).flat()
  })
}

// Преобразует версию NeoForge в версию Minecraft (например, 1.20.1-1.0.0 -> 1.20.1)
export function neoMc(v: string): string | null {
  const m = v.match(/^(\d+)\.(\d+)/)
  if (!m) return null
  const major = Number(m[1])
  const minor = Number(m[2])
  if (major === 47) return '1.20.1'
  if (major >= 20 && major <= 25) return minor === 0 ? `1.${major}` : `1.${major}.${minor}`
  if (major >= 26) return `${major}.${minor}`
  return null
}

function compareVersions(a: string, b: string): number {
  const left = a.split(/[.-]/).map((part) => (/^\d+$/.test(part) ? Number(part) : part))
  const right = b.split(/[.-]/).map((part) => (/^\d+$/.test(part) ? Number(part) : part))
  for (let i = 0; i < Math.max(left.length, right.length); i++) {
    const x = left[i]
    const y = right[i]
    if (x === undefined) return -1
    if (y === undefined) return 1
    if (x === y) continue
    if (typeof x === 'number' && typeof y === 'number') return x - y
    if (typeof x === 'number') return 1
    if (typeof y === 'number') return -1
    return x.localeCompare(y)
  }
  return 0
}

async function neoAll(): Promise<string[]> {
  return cached('neo:all', async () => {
    const xml = await getText(
      'https://maven.neoforged.net/releases/net/neoforged/neoforge/maven-metadata.xml'
    )
    return [...xml.matchAll(/<version>([^<]+)<\/version>/g)].map((m) => m[1])
  })
}

async function forgePromos(): Promise<Record<string, string>> {
  return cached('forge:promos', async () => {
    const data = await getJson<{ promos: Record<string, string> }>(
      'https://files.minecraftforge.net/net/minecraftforge/forge/promotions_slim.json'
    )
    return data.promos
  })
}

// Получает список версий для ядра (Paper, Folia, Purpur, Fabric, Forge, NeoForge, Velocity)
async function coreVersions(core: ServerCore): Promise<string[]> {
  return cached('core:' + core, async () => {
    if (core === 'velocity') return fillVersions('velocity')

    const mojang = await getMojangVersions()
    const releases = mojang.filter((v) => v.type === 'release')
    const ids = releases.map((v) => v.id)

    switch (core) {
      case 'vanilla':
        // Mojang убрал старые версии из манифеста, но их можно скачать с сайта
        return releases.filter((v) => v.releaseTime >= '2012-03-29').map((v) => v.id)
      case 'paper':
      case 'folia': {
        const set = new Set(await fillVersions(core))
        return ids.filter((v) => set.has(v))
      }
      case 'purpur': {
        const data = await getJson<{ versions: string[] }>('https://api.purpurmc.org/v2/purpur')
        const set = new Set(data.versions)
        return ids.filter((v) => set.has(v))
      }
      case 'fabric': {
        const data = await getJson<{ version: string }[]>(
          'https://meta.fabricmc.net/v2/versions/game'
        )
        const set = new Set(data.map((g) => g.version))
        return ids.filter((v) => set.has(v))
      }
      case 'forge': {
        const promos = await forgePromos()
        const set = new Set(Object.keys(promos).map((k) => k.replace(/-(latest|recommended)$/, '')))
        return ids.filter((v) => set.has(v))
      }
      case 'neoforge': {
        const set = new Set((await neoAll()).map(neoMc).filter((v): v is string => !!v))
        return ids.filter((v) => set.has(v))
      }
      default:
        return []
    }
  })
}

export async function getVersionsForCore(core: ServerCore): Promise<string[]> {
  return coreVersions(core)
}

// Матрица: какие версии поддерживает каждое ядро (кроме Velocity)
export async function getMatrix(): Promise<Record<string, string[]>> {
  const cores = ALL_CORES.filter((c) => c !== 'velocity')
  const results = await Promise.allSettled(cores.map((c) => coreVersions(c)))
  const out: Record<string, string[]> = {}
  cores.forEach((c, i) => {
    const r = results[i]
    out[c] = r.status === 'fulfilled' ? r.value : []
  })
  return out
}

export interface JarInfo {
  url: string // ссылка на скачивание jar
  fileName: string // имя файла, в который нужно сохранить jar
  build?: number // для Paper/Folia/Velocity
  coreVersion?: string // версия ядра (Fabric loader, Forge/NeoForge)
  installer?: boolean // true если это Forge/NeoForge installer, который создаёт runArgsFile вместо jar
}

async function fillJar(project: string, mcVersion: string): Promise<JarInfo> {
  const builds = await getJson<
    { id: number; channel: string; downloads: Record<string, { url: string; name: string }> }[]
  >(`https://fill.papermc.io/v3/projects/${project}/versions/${mcVersion}/builds`)

  // Сначала ищем стабильные сборки, если их нет, берём любую
  const stable = builds.filter((b) => b.channel === 'STABLE')
  const best = (stable.length ? stable : builds).sort((a, b) => b.id - a.id)[0]
  if (!best) throw new Error(`Для ${project} ${mcVersion} нет сборок`)

  const file = best.downloads['server:default']
  if (!file) throw new Error('В сборке нет серверного jar')
  return { url: file.url, fileName: file.name, build: best.id }
}

export async function getJarInfo(core: ServerCore, mcVersion: string): Promise<JarInfo> {
  switch (core) {
    case 'paper':
    case 'folia':
    case 'velocity':
      return fillJar(core, mcVersion)

    case 'purpur': {
      const info = await getJson<{ builds: { latest: string } }>(
        `https://api.purpurmc.org/v2/purpur/${mcVersion}`
      )
      const build = info.builds.latest
      return {
        url: `https://api.purpurmc.org/v2/purpur/${mcVersion}/${build}/download`,
        fileName: `purpur-${mcVersion}-${build}.jar`,
        build: Number(build)
      }
    }

    case 'fabric': {
      const [loaders, installers] = await Promise.all([
        getJson<{ version: string; stable: boolean }[]>(
          'https://meta.fabricmc.net/v2/versions/loader'
        ),
        getJson<{ version: string; stable: boolean }[]>(
          'https://meta.fabricmc.net/v2/versions/installer'
        )
      ])
      const loader = (loaders.find((l) => l.stable) ?? loaders[0])?.version
      const installer = (installers.find((i) => i.stable) ?? installers[0])?.version
      if (!loader || !installer) throw new Error('Не удалось получить версии Fabric')
      return {
        url: `https://meta.fabricmc.net/v2/versions/loader/${mcVersion}/${loader}/${installer}/server/jar`,
        fileName: `fabric-server-${mcVersion}-loader-${loader}.jar`,
        coreVersion: loader
      }
    }

    case 'forge': {
      const promos = await forgePromos()
      const v = promos[`${mcVersion}-recommended`] ?? promos[`${mcVersion}-latest`]
      if (!v) throw new Error(`Для Forge ${mcVersion} нет сборок`)
      const base = 'https://maven.minecraftforge.net/net/minecraftforge/forge'
      const a = `${mcVersion}-${v}`
      const b = `${mcVersion}-${v}-${mcVersion}` // иногда Forge выкладывает jar в папку с версией Minecraft, а иногда в папку с версией Forge
      const urlA = `${base}/${a}/forge-${a}-installer.jar`
      const urlB = `${base}/${b}/forge-${b}-installer.jar`
      const okA = await fetch(urlA, { method: 'HEAD', headers: { 'User-Agent': USER_AGENT } })
        .then((r) => r.ok)
        .catch(() => false)
      return {
        url: okA ? urlA : urlB,
        fileName: `forge-${a}-installer.jar`,
        coreVersion: v,
        installer: true
      }
    }

    case 'neoforge': {
      const all = (await neoAll()).filter((v) => neoMc(v) === mcVersion)
      const stable = all.filter((v) => !v.includes('-'))
      const v = (stable.length ? stable : all).sort(compareVersions).at(-1) // самая новая версия NeoForge
      if (!v) throw new Error(`Для NeoForge ${mcVersion} нет сборок`)
      return {
        url: `https://maven.neoforged.net/releases/net/neoforged/neoforge/${v}/neoforge-${v}-installer.jar`,
        fileName: `neoforge-${v}-installer.jar`,
        coreVersion: v,
        installer: true
      }
    }

    default: {
      // Vanilla: у каждой версии свой манифест
      const mojang = await getMojangVersions()
      const entry = mojang.find((v) => v.id === mcVersion)
      if (!entry) throw new Error(`Версия ${mcVersion} не найдена`)
      const detail = await getJson<{ downloads: { server?: { url: string } } }>(entry.url)
      if (!detail.downloads.server) throw new Error('У этой версии нет серверного jar')
      return { url: detail.downloads.server.url, fileName: `minecraft_server.${mcVersion}.jar` }
    }
  }
}

export async function getJavaMajor(mcVersion: string): Promise<number> {
  const mojang = await getMojangVersions()
  const entry = mojang.find((v) => v.id === mcVersion)
  if (!entry) return 21
  const detail = await getJson<{ javaVersion?: { majorVersion: number } }>(entry.url)
  const major = detail.javaVersion?.majorVersion ?? 8
  return major === 16 ? 17 : major // Mojang ошибочно указывает 16 для 1.17, но нужна 17
}

export function registerVersionsIpc(): void {
  ipcMain.handle('versions:list', (_e, core: ServerCore) => getVersionsForCore(core))
  ipcMain.handle('versions:matrix', () => getMatrix())
  ipcMain.handle('versions:jar', (_e, core: ServerCore, v: string) => getJarInfo(core, v))
  ipcMain.handle('versions:java', (_e, v: string) => getJavaMajor(v))
}