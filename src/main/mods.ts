import { app, dialog, ipcMain } from 'electron'
import {
  copyFileSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync
} from 'fs'
import { basename, join, relative, resolve, sep } from 'path'
import { randomUUID } from 'crypto'
import { loadServers } from './servers'
import { isServerActive } from './runner'
import { createServerBackup } from './backups'
import { extractZipEntries, readZipEntry, writeZip } from './archives'
import { readServerPropertyValues } from './properties'
import {
  downloadVerifiedFile,
  installModrinthVersion,
  listModrinthVersions,
  lookupModrinthHashes,
  searchModrinth,
  sha1OfFile
} from './modrinth'
import type { ServerConfig } from './types'

type SideSupport = 'client-only' | 'server-compatible' | 'unknown'

interface ModEntry {
  name: string
  enabled: boolean
  kind: 'plugin' | 'mod'
  sha1: string
  iconUrl: string | null
  clientSupport: SideSupport
}

interface ModrinthPackFile {
  path: string
  hashes: { sha1?: string; sha512?: string }
  downloads: string[]
  env?: { server?: string; client?: string }
}

interface ModrinthPackManifest {
  name: string
  versionId?: string
  overrides: string
  dependencies: Record<string, string>
  files: ModrinthPackFile[]
}

const MAX_PACK_FILES = 1000
const MAX_PACK_DOWNLOAD_BYTES = 2 * 1024 * 1024 * 1024
const PACK_CONTENT_ROOTS = new Set([
  'mods',
  'plugins',
  'config',
  'defaultconfigs',
  'kubejs',
  'scripts',
  'datapacks',
  'resourcepacks'
])

function getServer(id: string, requireStopped = true): ServerConfig {
  const server = loadServers().find((item) => item.id === id)
  if (!server) throw new Error('Сервер не найден')
  if (!server.installed) throw new Error('Сначала установите сервер')
  if (requireStopped && isServerActive(id)) throw new Error('Сначала остановите сервер')
  return server
}

function modFolder(server: ServerConfig): { folder: 'mods' | 'plugins'; kind: 'mod' | 'plugin' } {
  switch (server.core) {
    case 'fabric':
    case 'forge':
    case 'neoforge':
      return { folder: 'mods', kind: 'mod' }
    case 'paper':
    case 'purpur':
    case 'folia':
    case 'velocity':
      return { folder: 'plugins', kind: 'plugin' }
    default:
      throw new Error(`Для ядра ${server.core} нет модов или плагинов`)
  }
}

function supportedPackFolder(server: ServerConfig): 'mods' | 'plugins' | null {
  if (['fabric', 'forge', 'neoforge'].includes(server.core)) return 'mods'
  if (['paper', 'purpur', 'folia', 'velocity'].includes(server.core)) return 'plugins'
  return null
}

function safeWorldName(name: string): string {
  if (!/^[A-Za-z0-9_-][A-Za-z0-9_.-]{0,63}$/.test(name) || name === '.' || name === '..') {
    throw new Error('В server.properties указано небезопасное имя мира')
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

function safeArchivePath(value: string): string {
  const path = value.replace(/\\/g, '/')
  if (
    !path ||
    path.startsWith('/') ||
    /^[a-z]:/i.test(path) ||
    path.includes('\0') ||
    path.split('/').some((part) => !part || part === '.' || part === '..')
  ) {
    throw new Error(`Некорректный путь в паке: ${value}`)
  }
  return path
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function parseManifest(value: Buffer): ModrinthPackManifest {
  let parsed: unknown
  try {
    parsed = JSON.parse(value.toString('utf-8'))
  } catch {
    throw new Error('Файл modrinth.index.json повреждён')
  }
  if (!isRecord(parsed) || parsed.formatVersion !== 1 || !isRecord(parsed.dependencies)) {
    throw new Error('Неподдерживаемый формат Modrinth-пака')
  }
  if (!Array.isArray(parsed.files) || parsed.files.length > MAX_PACK_FILES) {
    throw new Error('Некорректное количество файлов в Modrinth-паке')
  }
  const files = parsed.files.map((entry): ModrinthPackFile => {
    if (
      !isRecord(entry) ||
      typeof entry.path !== 'string' ||
      !Array.isArray(entry.downloads) ||
      !isRecord(entry.hashes)
    ) {
      throw new Error('Некорректная запись файла в Modrinth-паке')
    }
    const hashes = entry.hashes
    const downloads = entry.downloads
    if (
      (typeof hashes.sha1 !== 'string' && typeof hashes.sha512 !== 'string') ||
      downloads.length === 0 ||
      downloads.some((url) => typeof url !== 'string')
    ) {
      throw new Error(`Нет проверяемой ссылки или контрольной суммы: ${entry.path}`)
    }
    const env = isRecord(entry.env) ? entry.env : undefined
    return {
      path: entry.path,
      hashes: {
        sha1: typeof hashes.sha1 === 'string' ? hashes.sha1 : undefined,
        sha512: typeof hashes.sha512 === 'string' ? hashes.sha512 : undefined
      },
      downloads: downloads as string[],
      env: env
        ? {
            server: typeof env.server === 'string' ? env.server : undefined,
            client: typeof env.client === 'string' ? env.client : undefined
          }
        : undefined
    }
  })
  const dependencies: Record<string, string> = {}
  for (const [key, dependency] of Object.entries(parsed.dependencies)) {
    if (typeof dependency !== 'string') throw new Error('Некорректные версии зависимостей в паке')
    dependencies[key] = dependency
  }
  return {
    name: typeof parsed.name === 'string' ? parsed.name : 'Modrinth pack',
    versionId: typeof parsed.versionId === 'string' ? parsed.versionId : undefined,
    overrides:
      typeof parsed.overrides === 'string' ? safeArchivePath(parsed.overrides) : 'overrides',
    dependencies,
    files
  }
}

function validatePackCompatibility(
  server: ServerConfig,
  dependencies: Record<string, string>
): void {
  if (dependencies.minecraft !== server.mcVersion) {
    throw new Error(
      `Пак для Minecraft ${dependencies.minecraft ?? 'неизвестной версии'}, сервер ${server.mcVersion}`
    )
  }
  const loader = server.core === 'neoforge' ? 'neoforge' : server.core
  if (['fabric', 'forge', 'neoforge'].includes(server.core)) {
    const packLoader = dependencies[loader]
    if (!packLoader) throw new Error(`В паке не указан загрузчик ${loader}`)
    if (server.coreVersion && packLoader !== server.coreVersion) {
      throw new Error(
        `Пак использует ${loader} ${packLoader}, сервер установлен с ${server.coreVersion}`
      )
    }
  } else if (server.core === 'vanilla') {
    const otherLoaders = ['fabric', 'forge', 'neoforge'].filter((key) => dependencies[key])
    if (otherLoaders.length) throw new Error(`Пак требует загрузчик ${otherLoaders.join(', ')}`)
  }
}

function packAllowedPath(server: ServerConfig, path: string): string | null {
  const normalized = safeArchivePath(path)
  const rootName = normalized.split('/')[0]
  const folder = supportedPackFolder(server)
  if (!PACK_CONTENT_ROOTS.has(rootName)) return null
  if (rootName === 'datapacks' && server.core === 'velocity') return null
  if ((rootName === 'mods' || rootName === 'plugins') && rootName !== folder) return null
  if (rootName === 'mods' && !normalized.toLowerCase().endsWith('.jar')) return null
  if (rootName === 'plugins' && !normalized.toLowerCase().endsWith('.jar')) return null
  return normalized
}

function copyPackFiles(root: string, server: ServerConfig): number {
  const content = join(root, 'content')
  if (!existsSync(content)) return 0
  const hasDatapacks = existsSync(join(content, 'datapacks'))
  const world =
    server.core !== 'velocity' && hasDatapacks
      ? safeWorldName(readServerPropertyValues(server.id)['level-name'] || 'world')
      : ''
  let copied = 0

  const copyTree = (current: string): void => {
    for (const entry of readdirSync(current, { withFileTypes: true })) {
      const source = join(current, entry.name)
      const rel = relative(content, source).split(sep).join('/')
      if (entry.isSymbolicLink())
        throw new Error(`Символическая ссылка в распакованном паке: ${rel}`)
      if (entry.isDirectory()) {
        copyTree(source)
        continue
      }
      if (!entry.isFile()) continue
      const mapped =
        world && rel.startsWith('datapacks/')
          ? `${world}/datapacks/${rel.slice('datapacks/'.length)}`
          : rel
      const target = resolve(server.dir, ...safeArchivePath(mapped).split('/'))
      const serverRoot = resolve(server.dir)
      const relativeTarget = relative(serverRoot, target)
      if (relativeTarget === '..' || relativeTarget.startsWith(`..${sep}`)) {
        throw new Error(`Путь пакета выходит за папку сервера: ${mapped}`)
      }
      const parent = target.slice(0, target.lastIndexOf(sep))
      const relativeParent = relative(serverRoot, parent)
      let currentParent = serverRoot
      for (const segment of relativeParent.split(sep).filter(Boolean)) {
        currentParent = join(currentParent, segment)
        if (existsSync(currentParent)) {
          const stats = lstatSync(currentParent)
          if (stats.isSymbolicLink() || !stats.isDirectory()) {
            throw new Error(`Небезопасный путь назначения: ${mapped}`)
          }
        } else {
          mkdirSync(currentParent)
        }
      }
      if (existsSync(target)) {
        const stats = lstatSync(target)
        if (stats.isSymbolicLink() || !stats.isFile()) {
          throw new Error(`Нельзя перезаписать небезопасный файл: ${mapped}`)
        }
      }
      copyFileSync(source, target)
      copied++
    }
  }
  copyTree(content)
  return copied
}

function addFolder(zip: import('yazl').ZipFile, source: string, archivePrefix: string): void {
  if (!pathExists(source)) return
  const rootStats = lstatSync(source)
  if (rootStats.isSymbolicLink() || !rootStats.isDirectory()) {
    throw new Error(`Небезопасный каталог для экспорта: ${source}`)
  }
  const visit = (dir: string): void => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const fullPath = join(dir, entry.name)
      const stats = lstatSync(fullPath)
      if (stats.isSymbolicLink()) continue
      if (stats.isDirectory()) {
        visit(fullPath)
      } else if (stats.isFile()) {
        const rel = relative(source, fullPath).split(sep).join('/')
        if (rel.split('/').some((part) => part.startsWith('.lodegate-stage-'))) continue
        zip.addFile(fullPath, `${archivePrefix}/${rel}`)
      }
    }
  }
  visit(source)
}

function addModJars(zip: import('yazl').ZipFile, source: string, archivePrefix: string): void {
  if (!pathExists(source)) return
  const rootStats = lstatSync(source)
  if (rootStats.isSymbolicLink() || !rootStats.isDirectory()) {
    throw new Error(`Небезопасный каталог для экспорта: ${source}`)
  }
  for (const entry of readdirSync(source, { withFileTypes: true })) {
    if (!entry.isFile() || entry.isSymbolicLink() || !entry.name.toLowerCase().endsWith('.jar'))
      continue
    if (entry.name.toLowerCase().endsWith('.jar.disabled')) continue
    zip.addFile(join(source, entry.name), `${archivePrefix}/${entry.name}`)
  }
}

function defaultPackFileName(server: ServerConfig, extension: string): string {
  const name = server.name.replace(/[<>:"/\\|?*]/g, '_').trim() || 'server'
  return `${name}.${extension}`
}

async function exportMrpack(server: ServerConfig): Promise<{ cancelled: boolean; path?: string }> {
  if (!['fabric', 'forge', 'neoforge'].includes(server.core)) {
    throw new Error('Формат .mrpack доступен для Fabric, Forge и NeoForge')
  }
  if (!server.coreVersion)
    throw new Error('Не удалось определить версию загрузчика для экспорта .mrpack')
  const { filePath, canceled } = await dialog.showSaveDialog({
    defaultPath: join(app.getPath('downloads'), defaultPackFileName(server, 'mrpack')),
    filters: [{ name: 'Modrinth modpack', extensions: ['mrpack'] }]
  })
  if (canceled || !filePath) return { cancelled: true }
  const loader = server.core
  const manifest = {
    formatVersion: 1,
    game: 'minecraft',
    versionId: `${server.mcVersion}-${server.coreVersion}`,
    name: server.name,
    summary: `${server.core} ${server.mcVersion} server pack`,
    files: [],
    dependencies: {
      minecraft: server.mcVersion,
      [loader]: server.coreVersion
    },
    overrides: 'overrides'
  }
  await writeZip(filePath, (zip) => {
    zip.addBuffer(Buffer.from(JSON.stringify(manifest, null, 2)), 'modrinth.index.json')
    addModJars(zip, join(server.dir, 'mods'), 'overrides/mods')
    for (const folder of ['config', 'defaultconfigs', 'kubejs', 'scripts']) {
      addFolder(zip, join(server.dir, folder), `overrides/${folder}`)
    }
  })
  return { cancelled: false, path: filePath }
}

async function exportServerPack(
  server: ServerConfig
): Promise<{ cancelled: boolean; path?: string }> {
  const { filePath, canceled } = await dialog.showSaveDialog({
    defaultPath: join(app.getPath('downloads'), defaultPackFileName(server, 'zip')),
    filters: [{ name: 'Lodegate server pack', extensions: ['zip'] }]
  })
  if (canceled || !filePath) return { cancelled: true }
  const folder = supportedPackFolder(server)
  const propertiesPath = join(server.dir, 'server.properties')
  const world =
    server.core !== 'velocity' && existsSync(propertiesPath)
      ? safeWorldName(readServerPropertyValues(server.id)['level-name'] || 'world')
      : ''
  await writeZip(filePath, (zip) => {
    zip.addBuffer(
      Buffer.from(
        JSON.stringify(
          {
            formatVersion: 1,
            name: server.name,
            core: server.core,
            coreVersion: server.coreVersion ?? '',
            minecraft: server.mcVersion
          },
          null,
          2
        )
      ),
      'lodegate-server-pack.json'
    )
    if (folder) addFolder(zip, join(server.dir, folder), folder)
    for (const path of ['config', 'defaultconfigs', 'kubejs', 'scripts']) {
      addFolder(zip, join(server.dir, path), path)
    }
    if (world) addFolder(zip, join(server.dir, world, 'datapacks'), 'datapacks')
  })
  return { cancelled: false, path: filePath }
}

async function importMrpack(
  server: ServerConfig,
  archive: string
): Promise<{ backupId: string; files: number }> {
  const entry = await readZipEntry(archive, 'modrinth.index.json')
  if (!entry) throw new Error('В архиве отсутствует modrinth.index.json')
  const manifest = parseManifest(entry)
  validatePackCompatibility(server, manifest.dependencies)
  const { folder } = modFolder(server)
  const stage = join(app.getPath('temp'), `lodegate-pack-${randomUUID()}`)
  mkdirSync(join(stage, 'content'), { recursive: true })
  try {
    let totalBytes = 0
    for (const item of manifest.files) {
      const path = safeArchivePath(item.path)
      if (!path.startsWith(`${folder}/`) || !path.toLowerCase().endsWith('.jar')) continue
      if (item.env?.server === 'unsupported') continue
      const url = item.downloads.find((candidate) => {
        try {
          const parsed = new URL(candidate)
          return parsed.protocol === 'https:' && parsed.hostname === 'cdn.modrinth.com'
        } catch {
          return false
        }
      })
      if (!url) throw new Error(`Нет безопасной ссылки для ${path}`)
      const target = resolve(stage, 'content', ...path.split('/'))
      mkdirSync(target.slice(0, target.lastIndexOf(sep)), { recursive: true })
      await downloadVerifiedFile(url, target, item.hashes, basename(path))
      totalBytes += statSync(target).size
      if (totalBytes > MAX_PACK_DOWNLOAD_BYTES) {
        throw new Error('Размер загружаемых файлов пака превысил 2 ГБ')
      }
    }
    const overridePrefixes = [...new Set([`${manifest.overrides}/`, 'server-overrides/'])]
    for (const prefix of overridePrefixes) {
      await extractZipEntries(archive, stage, (path) => {
        if (!path.startsWith(prefix)) return null
        const contentPath = path.slice(prefix.length)
        return contentPath && packAllowedPath(server, contentPath) ? `content/${contentPath}` : null
      })
    }
    const backup = await createServerBackup(server.id)
    try {
      return { backupId: backup.id, files: copyPackFiles(stage, server) }
    } catch (error) {
      throw new Error(
        `Не удалось полностью применить пак. Резервная копия создана: ${backup.id}. ${error instanceof Error ? error.message : String(error)}`,
        { cause: error }
      )
    }
  } finally {
    rmSync(stage, { recursive: true, force: true })
  }
}

async function importServerPack(
  server: ServerConfig,
  archive: string
): Promise<{ backupId: string; files: number }> {
  const marker = await readZipEntry(archive, 'lodegate-server-pack.json')
  if (!marker) {
    throw new Error('Это не Lodegate server pack. Для Modrinth используйте файл .mrpack.')
  }
  let metadata: unknown
  try {
    metadata = JSON.parse(marker.toString('utf-8'))
  } catch {
    throw new Error('Манифест server pack повреждён')
  }
  if (
    !isRecord(metadata) ||
    metadata.formatVersion !== 1 ||
    metadata.minecraft !== server.mcVersion ||
    metadata.core !== server.core ||
    (metadata.coreVersion && server.coreVersion && metadata.coreVersion !== server.coreVersion)
  ) {
    throw new Error('Версия Minecraft или ядро server pack не совпадает с сервером')
  }
  const stage = join(app.getPath('temp'), `lodegate-pack-${randomUUID()}`)
  mkdirSync(join(stage, 'content'), { recursive: true })
  try {
    await extractZipEntries(archive, stage, (path) => {
      if (path === 'lodegate-server-pack.json') return null
      const contentPath = packAllowedPath(server, path)
      return contentPath ? `content/${contentPath}` : null
    })
    const backup = await createServerBackup(server.id)
    try {
      return { backupId: backup.id, files: copyPackFiles(stage, server) }
    } catch (error) {
      throw new Error(
        `Не удалось полностью применить пак. Резервная копия создана: ${backup.id}. ${error instanceof Error ? error.message : String(error)}`,
        { cause: error }
      )
    }
  } finally {
    rmSync(stage, { recursive: true, force: true })
  }
}

async function importPack(
  server: ServerConfig
): Promise<{ cancelled: boolean; backupId?: string; files?: number }> {
  const result = await dialog.showOpenDialog({
    properties: ['openFile'],
    filters: [{ name: 'Modrinth or Lodegate server pack', extensions: ['mrpack', 'zip'] }]
  })
  if (result.canceled || !result.filePaths[0]) return { cancelled: true }
  const archive = result.filePaths[0]
  if (!statSync(archive).isFile()) throw new Error('Выбранный файл не является архивом')
  const modrinth = await readZipEntry(archive, 'modrinth.index.json')
  const imported = modrinth
    ? await importMrpack(server, archive)
    : await importServerPack(server, archive)
  return { cancelled: false, ...imported }
}

async function localModSupport(file: string): Promise<SideSupport> {
  const fabric = await readZipEntry(file, 'fabric.mod.json', 512 * 1024)
  if (fabric) {
    try {
      const metadata: unknown = JSON.parse(fabric.toString('utf-8'))
      if (isRecord(metadata) && metadata.environment === 'client') return 'client-only'
      if (
        isRecord(metadata) &&
        (metadata.environment === '*' || metadata.environment === 'server')
      ) {
        return 'server-compatible'
      }
    } catch {
      return 'unknown'
    }
  }
  return 'unknown'
}

interface GeyserArtifact {
  name: string
  sha256: string
}

interface GeyserBuild {
  project_id: string
  downloads: Record<string, GeyserArtifact>
}

type BedrockAuthMode = 'online' | 'floodgate'

function geyserPlatform(server: ServerConfig): 'spigot' | 'velocity' {
  if (['paper', 'purpur', 'folia'].includes(server.core)) return 'spigot'
  if (server.core === 'velocity') return 'velocity'
  throw new Error('GEYSER_UNSUPPORTED_CORE')
}

async function getGeyserBuild(projectId: 'geyser' | 'floodgate'): Promise<GeyserBuild> {
  const response = await fetch(
    `https://download.geysermc.org/v2/projects/${projectId}/versions/latest/builds/latest`,
    {
      headers: { 'User-Agent': 'Lodegate/1.0' },
      signal: AbortSignal.timeout(20000)
    }
  )
  if (!response.ok) throw new Error('GEYSER_DOWNLOAD_FAILED')
  const value: unknown = await response.json()
  if (!isRecord(value) || value.project_id !== projectId || !isRecord(value.downloads)) {
    throw new Error('GEYSER_DOWNLOAD_FAILED')
  }
  const downloads: Record<string, GeyserArtifact> = {}
  for (const [platform, item] of Object.entries(value.downloads)) {
    if (
      isRecord(item) &&
      typeof item.name === 'string' &&
      basename(item.name) === item.name &&
      /^[a-f0-9]{64}$/i.test(String(item.sha256))
    ) {
      downloads[platform] = { name: item.name, sha256: String(item.sha256) }
    }
  }
  return { project_id: projectId, downloads }
}

function ensurePluginDirectory(server: ServerConfig): string {
  const directory = join(server.dir, 'plugins')
  if (pathExists(directory)) {
    const stats = lstatSync(directory)
    if (stats.isSymbolicLink() || !stats.isDirectory()) {
      throw new Error('GEYSER_UNSAFE_PLUGIN_DIRECTORY')
    }
  } else {
    mkdirSync(directory, { recursive: true })
  }
  return directory
}

function pluginPresent(directory: string, prefix: string): boolean {
  return readdirSync(directory, { withFileTypes: true }).some(
    (entry) =>
      entry.name.toLowerCase().startsWith(prefix.toLowerCase()) &&
      (entry.isFile() || entry.isDirectory()) &&
      !entry.isSymbolicLink()
  )
}

async function installBedrockBridge(
  server: ServerConfig,
  useFloodgate: boolean
): Promise<{ installed: string[]; viaVersionInstalled: boolean }> {
  const platform = geyserPlatform(server)
  const directory = ensurePluginDirectory(server)
  if (pluginPresent(directory, 'geyser')) throw new Error('GEYSER_ALREADY_INSTALLED')
  if (useFloodgate && pluginPresent(directory, 'floodgate')) {
    throw new Error('GEYSER_ALREADY_INSTALLED')
  }

  const [geyser, floodgate] = await Promise.all([
    getGeyserBuild('geyser'),
    useFloodgate ? getGeyserBuild('floodgate') : Promise.resolve(null)
  ])
  const geyserArtifact = geyser.downloads[platform]
  const floodgateArtifact = floodgate?.downloads[platform]
  if (!geyserArtifact || (floodgate && !floodgateArtifact)) {
    throw new Error('GEYSER_UNSUPPORTED_PLATFORM')
  }
  const artifacts: { project: string; artifact: GeyserArtifact }[] = [
    { project: 'geyser', artifact: geyserArtifact },
    ...(floodgateArtifact ? [{ project: 'floodgate', artifact: floodgateArtifact }] : [])
  ]
  if (artifacts.some(({ artifact }) => pathExists(join(directory, artifact.name)))) {
    throw new Error('GEYSER_ALREADY_INSTALLED')
  }

  const stage = join(directory, `.lodegate-geyser-${randomUUID()}`)
  mkdirSync(stage)
  const downloaded: { path: string; artifact: GeyserArtifact }[] = []
  const installedPaths: string[] = []
  let viaVersionInstalled = false
  try {
    for (const { project, artifact } of artifacts) {
      const path = join(stage, artifact.name)
      await downloadVerifiedFile(
        `https://download.geysermc.org/v2/projects/${project}/versions/latest/builds/latest/downloads/${platform}`,
        path,
        { sha256: artifact.sha256 },
        artifact.name
      )
      downloaded.push({ path, artifact })
    }

    if (
      server.mcVersion !== '26.3' &&
      !readdirSync(directory).some((name) => /^viaversion.*\.jar(?:\.disabled)?$/i.test(name))
    ) {
      const versions = await listModrinthVersions(server, 'P1OZGk5p')
      if (versions.length === 0) throw new Error('GEYSER_VIAVERSION_UNAVAILABLE')
      await installModrinthVersion(server, versions[0].id)
      viaVersionInstalled = true
    }

    for (const { path, artifact } of downloaded) {
      const target = join(directory, artifact.name)
      if (pathExists(target)) throw new Error('GEYSER_ALREADY_INSTALLED')
      renameSync(path, target)
      installedPaths.push(target)
    }
    return {
      installed: installedPaths.map((path) => basename(path)),
      viaVersionInstalled
    }
  } catch (error) {
    for (const path of installedPaths) rmSync(path, { force: true })
    throw error
  } finally {
    rmSync(stage, { recursive: true, force: true })
  }
}

function setYamlSetting(contents: string, sectionName: string, key: string, value: string): string {
  const lines = contents.split(/\r?\n/)
  const sectionPattern = new RegExp(`^(\\s*)${sectionName}:\\s*(?:#.*)?$`)
  const sectionIndexes = lines.reduce<number[]>((found, line, index) => {
    if (sectionPattern.test(line)) found.push(index)
    return found
  }, [])
  if (sectionIndexes.length !== 1) throw new Error('GEYSER_CONFIG_UNSUPPORTED')
  const sectionIndex = sectionIndexes[0]
  const sectionIndent = lines[sectionIndex].match(/^\s*/)?.[0].length ?? 0
  let sectionEnd = lines.length
  for (let index = sectionIndex + 1; index < lines.length; index++) {
    const line = lines[index]
    if (!line.trim() || line.trimStart().startsWith('#')) continue
    const indent = line.match(/^\s*/)?.[0].length ?? 0
    if (indent <= sectionIndent) {
      sectionEnd = index
      break
    }
  }

  const keyPattern = new RegExp(`^(\\s*)${key}:\\s*(.*)$`)
  const keyIndexes: number[] = []
  for (let index = sectionIndex + 1; index < sectionEnd; index++) {
    const match = lines[index].match(keyPattern)
    if (match && match[1].length === sectionIndent + 2) keyIndexes.push(index)
  }
  if (keyIndexes.length > 1) throw new Error('GEYSER_CONFIG_UNSUPPORTED')
  const yamlValue = /^[A-Za-z0-9_-]+$/.test(value) ? value : JSON.stringify(value)
  if (keyIndexes.length === 1) {
    const index = keyIndexes[0]
    const match = lines[index].match(new RegExp(`^(\\s*${key}:\\s*)([^#]*?)(\\s+#.*)?$`))
    if (!match) throw new Error('GEYSER_CONFIG_UNSUPPORTED')
    lines[index] = `${match[1]}${yamlValue}${match[3] ?? ''}`
  } else {
    lines.splice(sectionEnd, 0, `${' '.repeat(sectionIndent + 2)}${key}: ${yamlValue}`)
  }
  return lines.join(contents.includes('\r\n') ? '\r\n' : '\n')
}

function configureBedrockBridge(
  server: ServerConfig,
  portValue: unknown,
  authModeValue: unknown
): { port: number; authMode: BedrockAuthMode; backupPath: string | null } {
  const platform = geyserPlatform(server)
  if (
    typeof portValue !== 'number' ||
    !Number.isInteger(portValue) ||
    portValue < 1024 ||
    portValue > 65535
  ) {
    throw new Error('INVALID_GEYSER_PORT')
  }
  if (authModeValue !== 'online' && authModeValue !== 'floodgate') {
    throw new Error('INVALID_GEYSER_AUTH_MODE')
  }
  const authMode = authModeValue
  const plugins = ensurePluginDirectory(server)
  const geyserName = platform === 'velocity' ? 'Geyser-Velocity' : 'Geyser-Spigot'
  const configPath = join(plugins, geyserName, 'config.yml')
  if (!pathExists(configPath)) throw new Error('GEYSER_CONFIG_NOT_FOUND')
  const configStats = lstatSync(configPath)
  if (configStats.isSymbolicLink() || !configStats.isFile() || configStats.size > 2 * 1024 * 1024) {
    throw new Error('GEYSER_CONFIG_UNSUPPORTED')
  }
  if (
    authMode === 'floodgate' &&
    !readdirSync(plugins).some((name) => /^floodgate.*\.jar$/i.test(name))
  ) {
    throw new Error('GEYSER_FLOODGATE_REQUIRED')
  }

  const contents = readFileSync(configPath, 'utf8')
  const updated = [
    ['bedrock', 'port', String(portValue)],
    ['bedrock', 'transport', 'nethernet'],
    ['bedrock', 'clone-remote-port', 'false'],
    ['remote', 'auth-type', authMode]
  ].reduce((text, [section, key, value]) => setYamlSetting(text, section, key, value), contents)
  if (updated === contents) return { port: portValue, authMode, backupPath: null }

  const backupPath = `${configPath}.lodegate-${randomUUID()}.bak`
  copyFileSync(configPath, backupPath)
  writeFileSync(configPath, updated, 'utf8')
  return { port: portValue, authMode, backupPath }
}

function registerModsIpc(): void {
  ipcMain.handle(
    'mods:list',
    async (_event, id: string): Promise<{ entries: ModEntry[]; analysisError?: string }> => {
      const server = getServer(id, false)
      if (server.core === 'vanilla') return { entries: [] }
      const { folder, kind } = modFolder(server)
      const directory = join(server.dir, folder)
      if (!pathExists(directory)) return { entries: [] }
      const directoryStats = lstatSync(directory)
      if (directoryStats.isSymbolicLink() || !directoryStats.isDirectory()) {
        throw new Error(`Небезопасный каталог ${folder}`)
      }
      const files = readdirSync(directory, { withFileTypes: true })
        .filter(
          (entry) =>
            entry.isFile() && !entry.isSymbolicLink() && /\.jar(?:\.disabled)?$/i.test(entry.name)
        )
        .map((entry) => {
          const enabled = /\.jar$/i.test(entry.name)
          const name = enabled ? entry.name : entry.name.slice(0, -'.disabled'.length)
          return { name, enabled, path: join(directory, entry.name) }
        })
      const entries: ModEntry[] = []
      let analysisError: string | undefined
      for (const file of files) {
        const sha1 = await sha1OfFile(file.path)
        entries.push({
          name: file.name,
          enabled: file.enabled,
          kind,
          sha1,
          iconUrl: null,
          clientSupport: kind === 'plugin' ? 'server-compatible' : await localModSupport(file.path)
        })
      }
      if (entries.length) {
        try {
          const info = await lookupModrinthHashes(entries.map((entry) => entry.sha1))
          for (const entry of entries) {
            const project = info.get(entry.sha1.toLowerCase())
            entry.iconUrl = project?.iconUrl ?? null
            if (kind === 'mod' && entry.clientSupport === 'unknown') {
              entry.clientSupport = project?.clientSupport ?? 'unknown'
            }
          }
        } catch (error) {
          analysisError = error instanceof Error ? error.message : String(error)
        }
      }
      return { entries, analysisError }
    }
  )

  ipcMain.handle('mods:toggle', (_event, id: string, name: string, enabled: boolean) => {
    const server = getServer(id)
    const { folder } = modFolder(server)
    if (basename(name) !== name || !/\.jar(?:\.disabled)?$/i.test(name)) {
      throw new Error('Некорректное имя файла')
    }
    const directory = join(server.dir, folder)
    if (pathExists(directory)) {
      const directoryStats = lstatSync(directory)
      if (directoryStats.isSymbolicLink() || !directoryStats.isDirectory()) {
        throw new Error(`Небезопасный каталог ${folder}`)
      }
    }
    const activeName = name.replace(/\.disabled$/i, '')
    const activePath = join(directory, activeName)
    const disabledPath = `${activePath}.disabled`
    const source = enabled ? disabledPath : activePath
    const destination = enabled ? activePath : disabledPath
    if (!existsSync(source) || !lstatSync(source).isFile())
      throw new Error('Файл мода или плагина не найден')
    if (existsSync(destination)) throw new Error('Файл с таким именем уже существует')
    renameSync(source, destination)
    return { ok: true }
  })

  ipcMain.handle('modrinth:search', (_event, id: string, query: string, offset?: number) => {
    const server = getServer(id, false)
    if (typeof query !== 'string') throw new Error('Некорректный поисковый запрос')
    return searchModrinth(server, query, offset)
  })

  ipcMain.handle('modrinth:versions', (_event, id: string, projectId: string) => {
    const server = getServer(id, false)
    return listModrinthVersions(server, projectId)
  })

  ipcMain.handle('modrinth:install', (_event, id: string, versionId: string) => {
    const server = getServer(id)
    if (typeof versionId !== 'string') throw new Error('Некорректная версия Modrinth')
    return installModrinthVersion(server, versionId)
  })

  ipcMain.handle('mods:bedrock:install', (_event, id: string, useFloodgate: unknown) => {
    const server = getServer(id)
    if (typeof useFloodgate !== 'boolean') throw new Error('INVALID_GEYSER_AUTH_MODE')
    return installBedrockBridge(server, useFloodgate)
  })

  ipcMain.handle('mods:bedrock:configure', (_event, id: string, port: unknown, authMode: unknown) =>
    configureBedrockBridge(getServer(id), port, authMode)
  )

  ipcMain.handle('mods:pack:import', (_event, id: string) => importPack(getServer(id)))
  ipcMain.handle('mods:pack:export', (_event, id: string) => exportMrpack(getServer(id)))
  ipcMain.handle('mods:serverpack:export', (_event, id: string) => exportServerPack(getServer(id)))
}

export { registerModsIpc }
