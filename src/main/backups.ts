import { app, ipcMain } from 'electron'
import { basename, dirname, join, resolve } from 'path'
import { randomUUID } from 'crypto'
import { cp, mkdir, readdir, rename, rm, stat } from 'fs/promises'
import { existsSync } from 'fs'
import { loadServers, saveImportedServer } from './servers'
import { isServerActive } from './runner'
import type { ServerConfig } from './types'

function serverBackupDir(id: string): string {
  return join(app.getPath('userData'), 'backups', id)
}

function getServer(id: string, requireStopped = true): ServerConfig {
  const server = loadServers().find((item) => item.id === id)
  if (!server) throw new Error('Сервер не найден')
  if (requireStopped && isServerActive(id)) throw new Error('Сначала остановите сервер')
  return server
}

async function createSnapshot(server: ServerConfig): Promise<{ id: string; createdAt: number }> {
  if (!existsSync(server.dir)) throw new Error('Папка сервера не найдена')
  const backupDir = serverBackupDir(server.id)
  const id = `${Date.now()}-${randomUUID()}`
  const target = join(backupDir, id)
  await mkdir(backupDir, { recursive: true })
  try {
    await cp(server.dir, target, { recursive: true, errorOnExist: true, force: false })
  } catch (error) {
    if (existsSync(target)) await rm(target, { recursive: true, force: true })
    throw error
  }
  return { id, createdAt: Date.now() }
}

export async function createServerBackup(id: string): Promise<{ id: string; createdAt: number }> {
  return createSnapshot(getServer(id))
}

function getBackupPath(serverId: string, backupId: string): string {
  if (!/^\d{13}-[0-9a-f-]{36}$/i.test(backupId)) throw new Error('Некорректная копия')
  const root = resolve(serverBackupDir(serverId))
  const target = resolve(root, backupId)
  if (dirname(target) !== root) throw new Error('Некорректный путь к копии')
  return target
}

export function registerBackupsIpc(): void {
  ipcMain.handle('backup:list', async (_event, id: string) => {
    getServer(id, false)
    const root = serverBackupDir(id)
    if (!existsSync(root)) return []
    const entries = await readdir(root, { withFileTypes: true })
    const backups = await Promise.all(
      entries
        .filter((entry) => entry.isDirectory() && /^\d{13}-[0-9a-f-]{36}$/i.test(entry.name))
        .map(async (entry) => ({
          id: entry.name,
          createdAt: (await stat(join(root, entry.name))).mtimeMs
        }))
    )
    return backups.sort((a, b) => b.createdAt - a.createdAt)
  })

  ipcMain.handle('backup:create', async (_event, id: string) => {
    return createServerBackup(id)
  })

  ipcMain.handle('backup:restore', async (_event, id: string, backupId: string) => {
    const server = getServer(id)
    const source = getBackupPath(id, backupId)
    if (!existsSync(source)) throw new Error('Копия не найдена')
    if (!(await stat(source)).isDirectory()) throw new Error('Резервная копия повреждена')

    const parent = dirname(server.dir)
    const staging = join(parent, `.${basename(server.dir)}.restore-${randomUUID()}`)
    const previous = join(parent, `.${basename(server.dir)}.previous-${randomUUID()}`)
    if (existsSync(server.dir)) await createSnapshot(server)
    await mkdir(parent, { recursive: true })
    try {
      await cp(source, staging, { recursive: true, errorOnExist: true, force: false })
      if (existsSync(server.dir)) await rename(server.dir, previous)
      await rename(staging, server.dir)
    } catch (error) {
      if (existsSync(previous) && !existsSync(server.dir)) await rename(previous, server.dir)
      throw error
    } finally {
      if (existsSync(staging)) await rm(staging, { recursive: true, force: true })
      if (existsSync(previous)) await rm(previous, { recursive: true, force: true })
    }
    return { ok: true }
  })

  ipcMain.handle('server:clone', async (_event, id: string, cloneName?: string) => {
    const source = getServer(id)
    if (!existsSync(source.dir)) throw new Error('Папка сервера не найдена')
    const baseName = `${basename(source.dir)}-test`
    let dir = join(dirname(source.dir), baseName)
    if (existsSync(dir)) dir = join(dirname(source.dir), `${baseName}-${Date.now()}`)
    const servers = loadServers()
    if (
      servers.some((server) => resolve(server.dir).toLowerCase() === resolve(dir).toLowerCase())
    ) {
      throw new Error('Папка клона уже используется другим сервером')
    }
    try {
      await cp(source.dir, dir, { recursive: true, errorOnExist: true, force: false })
    } catch (error) {
      if (existsSync(dir)) await rm(dir, { recursive: true, force: true })
      throw error
    }
    const clone: ServerConfig = {
      ...source,
      id: randomUUID(),
      name: cloneName?.trim() || `${source.name} (тест)`,
      dir,
      createdAt: Date.now(),
      launch: { ...source.launch }
    }
    try {
      saveImportedServer(clone)
    } catch (error) {
      await rm(dir, { recursive: true, force: true })
      throw error
    }
    return clone
  })
}
