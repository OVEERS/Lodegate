import { ipcMain, BrowserWindow } from 'electron'
import { spawn } from 'child_process'
import { join } from 'path'
import {
  createWriteStream,
  existsSync,
  mkdirSync,
  renameSync,
  rmSync
} from 'fs'
import { Readable } from 'stream'
import { pipeline } from 'stream/promises'
import { getJarInfo, getJavaMajor } from './versions'
import { loadServers, updateServer } from './servers'
import { ensureJava } from './java'
import { findForgeJar, findRunArgsFile } from './launch'
import type { InstallProgress } from './types'

const USER_AGENT = 'Lodegate/0.0.1 (https://github.com/OVEERS/Lodegate)'
const installing = new Set<string>()

function send(progress: InstallProgress): void {
  for (const win of BrowserWindow.getAllWindows()) {
    win.webContents.send('install:progress', progress)
  }
}

async function downloadFile(
  url: string,
  target: string,
  onProgress: (received: number, total: number) => void
): Promise<void> {
  const res = await fetch(url, { headers: { 'User-Agent': USER_AGENT } })
  if (!res.ok || !res.body) throw new Error(`HTTP ${res.status} для ${url}`)

  const total = Number(res.headers.get('content-length') ?? 0)
  let received = 0
  const part = target + '.part'

  const source = Readable.fromWeb(res.body as never)
  source.on('data', (chunk: Buffer) => {
    received += chunk.length
    onProgress(received, total)
  })

  try {
    await pipeline(source, createWriteStream(part))
    renameSync(part, target)
  } catch (e) {
    if (existsSync(part)) rmSync(part, { force: true })
    throw e
  }
}

// Запускает установщик Forge/NeoForge в режиме «только сервер»
function runInstaller(
  javaPath: string,
  dir: string,
  installerName: string,
  onLine: (line: string) => void
): Promise<void> {
  return new Promise((resolve, reject) => {
    const proc = spawn(javaPath, ['-jar', installerName, '--installServer'], { cwd: dir })
    const tail: string[] = []
    const onData = (d: Buffer): void => {
      for (const line of d.toString('utf-8').split(/\r?\n/)) {
        if (!line.trim()) continue
        tail.push(line)
        if (tail.length > 20) tail.shift()
        onLine(line)
      }
    }
    proc.stdout.on('data', onData)
    proc.stderr.on('data', onData)
    proc.on('error', reject)
    proc.on('close', (code) => {
      if (code === 0) resolve()
      else reject(new Error(`Установщик завершился с кодом ${code}: ${tail.slice(-4).join(' | ')}`))
    })
  })
}

export async function installServer(id: string): Promise<void> {
  if (installing.has(id)) throw new Error('Установка этого сервера уже выполняется')
  const server = loadServers().find((s) => s.id === id)
  if (!server) throw new Error('Сервер не найден')

  installing.add(id)
  try {
    send({ id, stage: 'preparing', received: 0, total: 0 })
    mkdirSync(server.dir, { recursive: true })

    const jar = await getJarInfo(server.core, server.mcVersion)
    const major = server.core === 'velocity' ? 21 : await getJavaMajor(server.mcVersion)

    let lastSent = 0
    const onProgress = (received: number, total: number): void => {
      const now = Date.now()
      if (now - lastSent < 100) return
      lastSent = now
      send({ id, stage: 'downloading', received, total })
    }

    let javaPath: string
    let jarName: string | undefined = 'server.jar'
    let runArgsFile: string | undefined

    if (!jar.installer) {
      // Paper / Folia / Velocity / Vanilla / Fabric: скачиваем готовый jar
      await downloadFile(jar.url, join(server.dir, 'server.jar'), onProgress)
      send({ id, stage: 'java', received: 0, total: 0 })
      javaPath = await ensureJava(major)
    } else {
      // Forge / NeoForge: скачиваем установщик, запускаем его, получаем runArgsFile
      send({ id, stage: 'java', received: 0, total: 0 })
      javaPath = await ensureJava(major)

      const installerName = jar.fileName
      const installerPath = join(server.dir, installerName)
      await downloadFile(jar.url, installerPath, onProgress)

      send({ id, stage: 'core', received: 0, total: 0 })
      await runInstaller(javaPath, server.dir, installerName, (line) => {
        send({ id, stage: 'core', received: 0, total: 0, message: line.slice(0, 120) })
      })

      for (const f of [installerName, `${installerName}.log`]) {
        const p = join(server.dir, f)
        if (existsSync(p)) rmSync(p, { force: true })
      }

      runArgsFile = findRunArgsFile(server.dir, server.core) ?? undefined
      if (runArgsFile) {
        jarName = undefined
      } else if (server.core === 'forge') {
        jarName = findForgeJar(server.dir) ?? undefined
        if (!jarName) throw new Error('После установки Forge не найден файл запуска')
      } else {
        throw new Error('После установки NeoForge не найден файл аргументов запуска')
      }
    }
    // Сохраняем данные о сервере
    updateServer(id, {
      installed: true,
      javaMajor: major,
      javaPath,
      jarName,
      runArgsFile,
      coreVersion: jar.coreVersion
    })
    send({ id, stage: 'done', received: 1, total: 1 })
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e)
    send({ id, stage: 'error', received: 0, total: 0, message })
    throw e
  } finally {
    installing.delete(id)
  }
}
// Регистрирует IPC для мастера установки
export function registerInstallerIpc(): void {
  ipcMain.handle('install:start', async (_e, id: string) => {
    try {
      await installServer(id)
      return { ok: true }
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : String(e) }
    }
  })
}