import { app, ipcMain, dialog, BrowserWindow, shell } from 'electron'
import { basename, join, resolve } from 'path'
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'fs'
import { randomUUID } from 'crypto'
import { findForgeJar, findRunArgsFile, sanitizeLaunch } from './launch'
import { isServerActive } from './runner'
import { ALL_CORES } from './types'
import type { ServerConfig, ServerCore } from './types'
import { neoMc } from './versions'
import { ensureJava } from './java'

function serversPath(): string {
  return join(app.getPath('userData'), 'servers.json')
}

export function loadServers(): ServerConfig[] {
  try {
    const file = serversPath()
    if (existsSync(file)) {
      const list = JSON.parse(readFileSync(file, 'utf-8')) as ServerConfig[]
      return list.map((s) => {
        const runArgsFile =
          (s.runArgsFile && existsSync(join(s.dir, s.runArgsFile)) ? s.runArgsFile : null) ??
          findRunArgsFile(s.dir, s.core)
        const forgeJar = s.core === 'forge' ? findForgeJar(s.dir) : null
        const launchFileExists =
          s.core === 'forge' || s.core === 'neoforge'
            ? !!runArgsFile || !!forgeJar
            : existsSync(join(s.dir, s.jarName || 'server.jar'))

        return {
          ...s,
          installed: (s.installed ?? false) && launchFileExists,
          jarName: s.jarName ?? forgeJar ?? undefined,
          runArgsFile: runArgsFile ?? undefined,
          launch: sanitizeLaunch(s.launch)
        }
      })
    }
  } catch (e) {
    console.error('Не удалось прочитать servers.json', e)
  }
  return []
}

function saveServers(list: ServerConfig[]): void {
  mkdirSync(app.getPath('userData'), { recursive: true })
  writeFileSync(serversPath(), JSON.stringify(list, null, 2), 'utf-8')
}

export function saveImportedServer(server: ServerConfig): void {
  const list = loadServers()
  if (
    list.some(
      (item) =>
        item.id === server.id || resolve(item.dir).toLowerCase() === resolve(server.dir).toLowerCase()
    )
  ) {
    throw new Error('Сервер или папка уже добавлены')
  }
  list.push(server)
  saveServers(list)
}

function findVersion(text: string): string | null {
  return text.match(/(?<!\d)(1\.\d+(?:\.\d+)?)(?!\d)/)?.[1] ?? null
}

export function detectServerImport(dir: string): {
  name: string
  core: ServerCore | null
  mcVersion: string | null
} {
  const root = resolve(dir)
  if (!existsSync(root)) throw new Error('Папка сервера не найдена')
  const entries = readdirSync(root)
  const artifacts = entries.filter((entry) => /\.jar$/i.test(entry))
  const hasNeoForge = existsSync(join(root, 'libraries', 'net', 'neoforged', 'neoforge'))
  const hasForge = existsSync(join(root, 'libraries', 'net', 'minecraftforge', 'forge'))
  const hasFabric = existsSync(join(root, 'libraries', 'net', 'fabricmc', 'fabric-loader'))
  const artifact = artifacts.find((f) =>
    /^(paper|purpur|folia|fabric-server|minecraft_server|velocity|forge|neoforge)[-_.]/i.test(f)
  )

  let core: ServerCore | null = null
  let version: string | null = null
  if (hasNeoForge || artifacts.some((f) => /^neoforge[-_.]/i.test(f))) {
    core = 'neoforge'
    const args = findRunArgsFile(root, core)
    const neoVersion = args ? args.split(/[\\/]/).slice(-2, -1)[0] : null
    version = neoVersion ? neoMc(neoVersion) : null
  } else if (hasForge || artifacts.some((f) => /^forge[-_.]/i.test(f))) {
    core = 'forge'
    const args = findRunArgsFile(root, core)
    version = args ? findVersion(args.split(/[\\/]/).slice(-2, -1)[0]) : null
    version ??= findVersion(artifacts.find((f) => /^forge[-_.]/i.test(f)) ?? '')
  } else if (hasFabric || artifacts.some((f) => /^fabric-server[-_.]/i.test(f))) {
    core = 'fabric'
    version = findVersion(artifacts.find((f) => /^fabric-server[-_.]/i.test(f)) ?? '')
  } else if (artifact) {
    if (/^paper[-_.]/i.test(artifact)) core = 'paper'
    else if (/^purpur[-_.]/i.test(artifact)) core = 'purpur'
    else if (/^folia[-_.]/i.test(artifact)) core = 'folia'
    else if (/^minecraft_server[._-]/i.test(artifact)) core = 'vanilla'
    else if (/^velocity[-_.]/i.test(artifact)) core = 'velocity'
    version = findVersion(artifact)
  } else if (existsSync(join(root, 'velocity.toml'))) {
    core = 'velocity'
  }

  return { name: basename(root), core, mcVersion: version }
}

export function updateServer(id: string, patch: Partial<ServerConfig>): void {
  const list = loadServers().map((s) => (s.id === id ? { ...s, ...patch } : s))
  saveServers(list)
}

export function registerServersIpc(): void {
  ipcMain.handle('servers:list', () => loadServers())

  ipcMain.handle(
    'servers:add',
    (_event, data: Omit<ServerConfig, 'id' | 'createdAt' | 'installed' | 'launch'>) => {
      const list = loadServers()
      const dir = resolve(data.dir)
      if (list.some((item) => resolve(item.dir).toLowerCase() === dir.toLowerCase())) {
        throw new Error('Эта папка уже добавлена')
      }
      const server: ServerConfig = {
        ...data,
        dir,
        id: randomUUID(),
        createdAt: Date.now(),
        installed: false,
        launch: sanitizeLaunch(undefined)
      }
      list.push(server)
      saveServers(list)
      return server
    }
  )

  ipcMain.handle('servers:detectImport', (_event, dir: string) => detectServerImport(dir))

  ipcMain.handle(
    'servers:import',
    async (_event, data: { name: string; core: ServerCore; mcVersion: string; dir: string }) => {
      if (!ALL_CORES.includes(data.core)) throw new Error('Неизвестный тип сервера')
      if (!/^[\w.+-]+$/.test(data.mcVersion)) throw new Error('Некорректная версия сервера')
      const dir = resolve(data.dir)
      const list = loadServers()
      if (list.some((server) => resolve(server.dir).toLowerCase() === dir.toLowerCase())) {
        throw new Error('Эта папка уже добавлена')
      }
      if (!existsSync(dir)) throw new Error('Папка сервера не найдена')

      const runArgsFile = findRunArgsFile(dir, data.core) ?? undefined
      const forgeJar = data.core === 'forge' ? findForgeJar(dir) ?? undefined : undefined
      const candidates = readdirSync(dir).filter((entry) => /\.jar$/i.test(entry))
      const escapedCore = data.core.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
      const preferred = candidates.find((entry) =>
        new RegExp(`^${escapedCore}[-_.]`, 'i').test(entry)
      )
      const vanilla = candidates.find((entry) => /^minecraft_server[._-]/i.test(entry))
      const unambiguousJar = candidates.filter((entry) => !/(installer|shim)\.jar$/i.test(entry))
      const jarName =
        forgeJar ??
        preferred ??
        vanilla ??
        (candidates.find((entry) => entry.toLowerCase() === 'server.jar') ??
          (unambiguousJar.length === 1 ? unambiguousJar[0] : undefined))
      if (!runArgsFile && !jarName) {
        throw new Error('В выбранной папке не найден файл запуска (.jar)')
      }
      if (data.core === 'neoforge' && !runArgsFile) {
        throw new Error('Не найдены аргументы запуска NeoForge. Установка ядра не завершена.')
      }
      if (data.core === 'forge' && !runArgsFile && !forgeJar) {
        throw new Error('Не найдены файлы запуска Forge. Установка ядра не завершена.')
      }

      const parts = data.mcVersion.split('.').map(Number)
      const javaMajor =
        data.core === 'velocity'
          ? 21
          : parts[0] !== 1
            ? 21
            : parts[1] >= 20 && (parts[1] > 20 || (parts[2] ?? 0) >= 5)
              ? 21
              : parts[1] >= 17
                ? 17
                : 8
      const javaPath = await ensureJava(javaMajor)
      const server: ServerConfig = {
        id: randomUUID(),
        name: data.name.trim() || basename(dir),
        core: data.core,
        mcVersion: data.mcVersion,
        dir,
        minRamMb: 2048,
        maxRamMb: 4096,
        createdAt: Date.now(),
        installed: true,
        javaMajor,
        javaPath,
        jarName,
        runArgsFile,
        launch: sanitizeLaunch(undefined)
      }
      list.push(server)
      saveServers(list)
      return server
    }
  )

  ipcMain.handle('servers:remove', async (_event, id: string, deleteFiles: boolean) => {
    const server = loadServers().find((s) => s.id === id)
    if (!server) throw new Error('Сервер не найден')
    if (isServerActive(id)) throw new Error('Сначала остановите сервер')
    if (deleteFiles && existsSync(server.dir)) await shell.trashItem(server.dir)
    const list = loadServers().filter((s) => s.id !== id)
    saveServers(list)
    return list
  })

  ipcMain.handle('servers:defaultDir', () => {
    return join(app.getPath('documents'), 'Lodegate', 'servers')
  })

  ipcMain.handle('servers:pickFolder', async () => {
    const win = BrowserWindow.getFocusedWindow()
    const options = {
      properties: ['openDirectory', 'createDirectory'] as ('openDirectory' | 'createDirectory')[]
    }
    const result = win
      ? await dialog.showOpenDialog(win, options)
      : await dialog.showOpenDialog(options)
    return result.canceled ? null : result.filePaths[0]
  })
}