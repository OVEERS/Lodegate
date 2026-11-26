import { createHash, randomUUID } from 'crypto'
import {
  createReadStream,
  createWriteStream,
  existsSync,
  lstatSync,
  mkdirSync,
  renameSync,
  rmSync,
  statSync
} from 'fs'
import { basename, join } from 'path'
import { Transform } from 'stream'
import { Readable } from 'stream'
import { pipeline } from 'stream/promises'
import type { ServerConfig } from './types'

const API = 'https://api.modrinth.com/v2'
const USER_AGENT = 'Lodegate/0.0.1 (https://github.com/OVEERS/Lodegate)'
const MAX_MOD_BYTES = 512 * 1024 * 1024
const MAX_INSTALL_BYTES = 2 * 1024 * 1024 * 1024

export interface ModrinthHit {
  project_id: string
  slug: string
  title: string
  description: string
  downloads: number
  icon_url: string | null
  categories: string[]
}

export interface ModrinthVersionChoice {
  id: string
  version_number: string
  game_versions: string[]
  loaders: string[]
}

export interface ModrinthHashInfo {
  clientSupport: 'client-only' | 'server-compatible' | 'unknown'
  iconUrl: string | null
}

interface ModrinthFile {
  filename: string
  url: string
  primary?: boolean
  size?: number
  hashes?: { sha1?: string; sha256?: string; sha512?: string }
}

interface ModrinthVersion {
  id: string
  project_id: string
  version_number: string
  game_versions: string[]
  loaders: string[]
  files: ModrinthFile[]
  dependencies: {
    version_id?: string | null
    project_id?: string | null
    dependency_type: string
  }[]
}

function requestHeaders(): HeadersInit {
  return { 'User-Agent': USER_AGENT, Accept: 'application/json' }
}

function safeIconUrl(value: string | null | undefined): string | null {
  if (!value) return null
  try {
    const url = new URL(value)
    return url.protocol === 'https:' && url.hostname === 'cdn.modrinth.com' ? url.toString() : null
  } catch {
    return null
  }
}

async function getJson<T>(url: string): Promise<T> {
  const response = await fetch(url, {
    headers: requestHeaders(),
    signal: AbortSignal.timeout(15000)
  })
  if (!response.ok) {
    const body = (await response.text()).slice(0, 300)
    throw new Error(`Modrinth HTTP ${response.status}: ${body || response.statusText}`)
  }
  return (await response.json()) as T
}

function targetInfo(server: ServerConfig): {
  folder: 'mods' | 'plugins'
  loader: string
  projectType: string
} {
  switch (server.core) {
    case 'fabric':
      return { folder: 'mods', loader: 'fabric', projectType: 'mod' }
    case 'forge':
      return { folder: 'mods', loader: 'forge', projectType: 'mod' }
    case 'neoforge':
      return { folder: 'mods', loader: 'neoforge', projectType: 'mod' }
    case 'paper':
    case 'purpur':
    case 'folia':
    case 'velocity':
      return {
        folder: 'plugins',
        loader: server.core === 'folia' ? 'paper' : server.core,
        projectType: 'plugin'
      }
    default:
      throw new Error(`Для ядра ${server.core} нет каталога модов или плагинов`)
  }
}

export async function searchModrinth(
  server: ServerConfig,
  query: string,
  offset = 0
): Promise<{ hits: ModrinthHit[]; total_hits: number }> {
  const { loader, projectType } = targetInfo(server)
  const facets = [
    [`project_type:${projectType}`],
    [`versions:${server.mcVersion}`],
    [`categories:${loader}`]
  ]
  const params = new URLSearchParams({
    query: query.slice(0, 120),
    facets: JSON.stringify(facets),
    limit: '20',
    offset: String(Math.max(0, Math.min(10000, Math.floor(offset))))
  })
  return getJson(`${API}/search?${params.toString()}`)
}

async function getVersion(id: string): Promise<ModrinthVersion> {
  if (!/^[\w-]{1,128}$/.test(id)) throw new Error('Некорректный идентификатор версии Modrinth')
  return getJson(`${API}/version/${encodeURIComponent(id)}`)
}

async function getCompatibleVersion(
  projectId: string,
  server: ServerConfig
): Promise<ModrinthVersion> {
  if (!/^[\w-]{1,128}$/.test(projectId))
    throw new Error('Некорректный идентификатор проекта Modrinth')
  const { loader } = targetInfo(server)
  const params = new URLSearchParams({
    game_versions: JSON.stringify([server.mcVersion]),
    loaders: JSON.stringify([loader])
  })
  const versions = await getJson<ModrinthVersion[]>(
    `${API}/project/${encodeURIComponent(projectId)}/version?${params.toString()}`
  )
  const compatible = versions.find(
    (version) =>
      version.game_versions.includes(server.mcVersion) && version.loaders.includes(loader)
  )
  if (!compatible) {
    throw new Error(
      `Не найдена совместимая версия зависимости ${projectId} для ${server.mcVersion}/${loader}`
    )
  }
  return compatible
}

export async function listModrinthVersions(
  server: ServerConfig,
  projectId: string
): Promise<ModrinthVersionChoice[]> {
  const { loader } = targetInfo(server)
  if (!/^[\w-]{1,128}$/.test(projectId))
    throw new Error('Некорректный идентификатор проекта Modrinth')
  const params = new URLSearchParams({
    game_versions: JSON.stringify([server.mcVersion]),
    loaders: JSON.stringify([loader])
  })
  const versions = await getJson<ModrinthVersion[]>(
    `${API}/project/${encodeURIComponent(projectId)}/version?${params.toString()}`
  )
  return versions
    .filter(
      (version) =>
        version.game_versions.includes(server.mcVersion) && version.loaders.includes(loader)
    )
    .map(({ id, version_number, game_versions, loaders }) => ({
      id,
      version_number,
      game_versions,
      loaders
    }))
}

async function collectRequiredVersions(
  version: ModrinthVersion,
  server: ServerConfig,
  collected: ModrinthVersion[],
  visited: Set<string>,
  depth: number
): Promise<void> {
  if (depth > 20) throw new Error('Слишком глубокая цепочка зависимостей')
  if (visited.has(version.id)) return
  if (visited.size >= 100) throw new Error('Слишком много обязательных зависимостей')
  visited.add(version.id)
  for (const dependency of version.dependencies ?? []) {
    if (dependency.dependency_type !== 'required') continue
    if (dependency.version_id) {
      await collectRequiredVersions(
        await getVersion(dependency.version_id),
        server,
        collected,
        visited,
        depth + 1
      )
    } else if (dependency.project_id) {
      await collectRequiredVersions(
        await getCompatibleVersion(dependency.project_id, server),
        server,
        collected,
        visited,
        depth + 1
      )
    } else {
      throw new Error('У обязательной зависимости Modrinth не указан проект или версия')
    }
  }
  if (!version.game_versions.includes(server.mcVersion)) {
    throw new Error(`Версия ${version.version_number} несовместима с Minecraft ${server.mcVersion}`)
  }
  const { loader } = targetInfo(server)
  if (!version.loaders.includes(loader)) {
    throw new Error(`Версия ${version.version_number} несовместима с загрузчиком ${loader}`)
  }
  collected.push(version)
}

async function sha1File(file: string): Promise<string> {
  const hash = createHash('sha1')
  for await (const chunk of createReadStream(file)) hash.update(chunk)
  return hash.digest('hex')
}

export async function downloadVerifiedFile(
  fileUrl: string,
  target: string,
  hashes?: { sha1?: string; sha256?: string; sha512?: string },
  fileName = basename(new URL(fileUrl).pathname)
): Promise<void> {
  const url = new URL(fileUrl)
  if (url.protocol !== 'https:') throw new Error('Modrinth вернул небезопасную ссылку на файл')
  if (!hashes?.sha1 && !hashes?.sha256 && !hashes?.sha512) {
    throw new Error(`Для файла ${fileName} не указана контрольная сумма`)
  }
  const response = await fetch(url, {
    headers: requestHeaders(),
    signal: AbortSignal.timeout(60000)
  })
  if (!response.ok || !response.body) {
    throw new Error(`Не удалось скачать ${fileName}: HTTP ${response.status}`)
  }
  if (new URL(response.url).protocol !== 'https:') {
    throw new Error('Ссылка перенаправила на небезопасный адрес')
  }
  const declaredSize = Number(response.headers.get('content-length') ?? 0)
  if (declaredSize > MAX_MOD_BYTES) throw new Error(`Файл ${fileName} превышает 512 МБ`)
  const temporary = `${target}.part`
  const hash = createHash('sha1')
  const sha256 = hashes.sha256 ? createHash('sha256') : null
  let received = 0
  const hashing = new Transform({
    transform(chunk: Buffer, _encoding, callback) {
      received += chunk.length
      if (received > MAX_MOD_BYTES) {
        callback(new Error(`Файл ${fileName} превышает 512 МБ`))
        return
      }
      hash.update(chunk)
      sha256?.update(chunk)
      callback(null, chunk)
    }
  })
  try {
    await pipeline(Readable.fromWeb(response.body as never), hashing, createWriteStream(temporary))
    const actualHash = hash.digest('hex')
    if (hashes?.sha1 && actualHash.toLowerCase() !== hashes.sha1.toLowerCase()) {
      throw new Error(`Контрольная сумма ${fileName} не совпадает`)
    }
    if (hashes?.sha256 && sha256?.digest('hex').toLowerCase() !== hashes.sha256.toLowerCase()) {
      throw new Error(`Контрольная сумма ${fileName} не совпадает`)
    }
    if (hashes?.sha512) {
      const digest = createHash('sha512')
      for await (const chunk of createReadStream(temporary)) digest.update(chunk)
      if (digest.digest('hex').toLowerCase() !== hashes.sha512.toLowerCase()) {
        throw new Error(`Контрольная сумма ${fileName} не совпадает`)
      }
    }
    renameSync(temporary, target)
  } catch (error) {
    if (existsSync(temporary)) rmSync(temporary, { force: true })
    throw error
  }
}

function safeFileName(fileName: string): string {
  const name = basename(fileName.replace(/\\/g, '/')).replace(/[<>:"/\\|?*]/g, '_')
  if (!name || name.startsWith('.') || !/\.jar$/i.test(name)) {
    throw new Error(`Некорректный JAR-файл Modrinth: ${fileName}`)
  }
  return name
}

function pathExists(path: string): boolean {
  try {
    lstatSync(path)
    return true
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false
    throw error
  }
}

function uniqueTarget(dir: string, fileName: string): string {
  const ext = fileName.slice(fileName.lastIndexOf('.'))
  const stem = fileName.slice(0, -ext.length)
  for (let index = 0; index < 1000; index++) {
    const name = index === 0 ? fileName : `${stem} (${index + 1})${ext}`
    const target = join(dir, name)
    if (!pathExists(target)) return target
  }
  throw new Error(`Не удалось выбрать имя для ${fileName}`)
}

export async function installModrinthVersion(
  server: ServerConfig,
  versionId: string
): Promise<{ installed: string[]; dependencies: number }> {
  const { folder } = targetInfo(server)
  const directory = join(server.dir, folder)
  if (pathExists(directory)) {
    const stats = lstatSync(directory)
    if (stats.isSymbolicLink() || !stats.isDirectory()) {
      throw new Error(`Небезопасный каталог ${folder}`)
    }
  } else {
    mkdirSync(directory, { recursive: true })
  }

  const collected: ModrinthVersion[] = []
  await collectRequiredVersions(await getVersion(versionId), server, collected, new Set(), 0)
  const stage = join(directory, `.lodegate-stage-${randomUUID()}`)
  mkdirSync(stage)
  const staged: { path: string; name: string; hash: string }[] = []
  const installedPaths: string[] = []
  try {
    let totalBytes = 0
    for (let index = 0; index < collected.length; index++) {
      const version = collected[index]
      const candidates = version.files.filter((file) => /\.jar$/i.test(file.filename))
      const file = candidates.find((candidate) => candidate.primary) ?? candidates[0]
      if (!file) throw new Error(`В версии ${version.version_number} нет JAR-файла`)
      const name = safeFileName(file.filename)
      const path = join(stage, `${index}-${name}`)
      await downloadVerifiedFile(file.url, path, file.hashes, file.filename)
      totalBytes += statSync(path).size
      if (totalBytes > MAX_INSTALL_BYTES) {
        throw new Error('Размер загрузки модов превысил 2 ГБ')
      }
      const hash = await sha1File(path)
      staged.push({ path, name, hash })
    }

    const installed: string[] = []
    for (const item of staged) {
      const directTarget = join(directory, item.name)
      if (pathExists(directTarget)) {
        const stats = lstatSync(directTarget)
        if (stats.isSymbolicLink() || !stats.isFile()) {
          throw new Error(`Небезопасный целевой файл ${item.name}`)
        }
        if ((await sha1File(directTarget)) === item.hash) continue
      }
      const target = uniqueTarget(directory, item.name)
      renameSync(item.path, target)
      installedPaths.push(target)
      installed.push(basename(target))
    }
    return { installed, dependencies: Math.max(0, collected.length - 1) }
  } catch (error) {
    for (const path of installedPaths) rmSync(path, { force: true })
    throw error
  } finally {
    rmSync(stage, { recursive: true, force: true })
  }
}

export async function lookupModrinthHashes(
  hashes: string[]
): Promise<Map<string, ModrinthHashInfo>> {
  const result = new Map<string, ModrinthHashInfo>()
  for (const hash of hashes) {
    result.set(hash.toLowerCase(), { clientSupport: 'unknown', iconUrl: null })
  }
  for (let offset = 0; offset < hashes.length; offset += 100) {
    const batch = hashes.slice(offset, offset + 100)
    const response = await fetch(`${API}/version_files`, {
      method: 'POST',
      headers: { ...requestHeaders(), 'Content-Type': 'application/json' },
      body: JSON.stringify({ hashes: batch, algorithm: 'sha1' }),
      signal: AbortSignal.timeout(15000)
    })
    if (!response.ok) {
      throw new Error(`Modrinth HTTP ${response.status} при анализе установленных модов`)
    }
    const versions = (await response.json()) as Record<string, ModrinthVersion>
    const entries = Object.entries(versions)
    const projectIds = [...new Set(entries.map(([, version]) => version.project_id))]
    const projectInfo = new Map<string, { side: string; iconUrl: string | null }>()
    for (let index = 0; index < projectIds.length; index += 6) {
      const batchIds = projectIds.slice(index, index + 6)
      const projects = await Promise.all(
        batchIds.map((id) =>
          getJson<{ id: string; server_side?: string; icon_url?: string | null }>(
            `${API}/project/${encodeURIComponent(id)}`
          )
        )
      )
      for (const project of projects) {
        projectInfo.set(project.id, {
          side: project.server_side ?? 'unknown',
          iconUrl: safeIconUrl(project.icon_url)
        })
      }
    }
    for (const [hash, version] of entries) {
      const project = projectInfo.get(version.project_id)
      result.set(hash.toLowerCase(), {
        clientSupport:
          project?.side === 'unsupported'
            ? 'client-only'
            : project
              ? 'server-compatible'
              : 'unknown',
        iconUrl: project?.iconUrl ?? null
      })
    }
  }
  return result
}

export async function classifyModrinthHashes(
  hashes: string[]
): Promise<Map<string, 'client-only' | 'server-compatible' | 'unknown'>> {
  const info = await lookupModrinthHashes(hashes)
  return new Map([...info].map(([hash, value]) => [hash, value.clientSupport]))
}

export async function sha1OfFile(file: string): Promise<string> {
  return sha1File(file)
}
