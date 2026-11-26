import { dialog, ipcMain, shell } from 'electron'
import { basename, join } from 'path'
import { copyFileSync, existsSync, lstatSync, mkdirSync, readdirSync, statSync } from 'fs'
import { loadServers } from './servers'
import { isServerActive } from './runner'
import { patchServerPropertyValues, readServerPropertyValues } from './properties'
import { readZipEntry } from './archives'
import type { ServerConfig } from './types'

const WORLD_NAME = /^[A-Za-z0-9_-][A-Za-z0-9_.-]{0,63}$/

function getServer(id: string, requireStopped = true): ServerConfig {
  const server = loadServers().find((item) => item.id === id)
  if (!server) throw new Error('Сервер не найден')
  if (server.core === 'velocity') throw new Error('У Velocity нет игрового мира')
  if (!server.installed) throw new Error('Сначала установите сервер')
  if (requireStopped && isServerActive(id)) throw new Error('Сначала остановите сервер')
  return server
}

function activeWorldName(id: string): string {
  const name = readServerPropertyValues(id)['level-name'] || 'world'
  validateWorldName(name)
  return name
}

function validateWorldName(name: string): void {
  if (!WORLD_NAME.test(name) || name === '.' || name === '..') {
    throw new Error(
      'Имя мира должно содержать только латинские буквы, цифры, точку, дефис или подчёркивание'
    )
  }
}

function sameWorldName(first: string, second: string): boolean {
  return process.platform === 'win32'
    ? first.toLowerCase() === second.toLowerCase()
    : first === second
}

function datapackDir(serverDir: string, worldName: string): string {
  return join(serverDir, worldName, 'datapacks')
}

function getDatapackDir(serverDir: string, worldName: string): string {
  const worldDir = join(serverDir, worldName)
  if (existsSync(worldDir)) {
    const worldStats = lstatSync(worldDir)
    if (worldStats.isSymbolicLink() || !worldStats.isDirectory()) {
      throw new Error('Небезопасный путь к миру')
    }
  }
  const directory = datapackDir(serverDir, worldName)
  if (existsSync(directory)) {
    const directoryStats = lstatSync(directory)
    if (directoryStats.isSymbolicLink() || !directoryStats.isDirectory()) {
      throw new Error('Небезопасный путь к датапакам')
    }
  }
  return directory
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

export function registerWorldsIpc(): void {
  ipcMain.handle('worlds:list', (_event, id: string) => {
    const server = getServer(id, false)
    const properties = readServerPropertyValues(id)
    const active = properties['level-name'] || 'world'
    validateWorldName(active)
    const worlds = readdirSync(server.dir, { withFileTypes: true })
      .filter(
        (entry) => entry.isDirectory() && existsSync(join(server.dir, entry.name, 'level.dat'))
      )
      .map((entry) => entry.name)
      .sort((a, b) => a.localeCompare(b))
    const packsDir = getDatapackDir(server.dir, active)
    const datapacks = existsSync(packsDir)
      ? readdirSync(packsDir, { withFileTypes: true })
          .filter((entry) => entry.isFile() && entry.name.toLowerCase().endsWith('.zip'))
          .map((entry) => entry.name)
          .sort((a, b) => a.localeCompare(b))
      : []

    return {
      active,
      worlds,
      datapacks,
      settings: {
        seed: properties['level-seed'] ?? '',
        type: properties['level-type'] ?? 'minecraft:normal',
        structures: properties['generate-structures'] !== 'false'
      }
    }
  })

  ipcMain.handle(
    'worlds:add',
    (
      _event,
      id: string,
      name: string,
      settings: { seed: string; type: string; structures: boolean }
    ) => {
      const server = getServer(id)
      validateWorldName(name)
      if (existsSync(join(server.dir, name))) {
        throw new Error('Мир с таким именем уже существует')
      }
      if (
        !settings ||
        typeof settings.seed !== 'string' ||
        typeof settings.type !== 'string' ||
        typeof settings.structures !== 'boolean'
      ) {
        throw new Error('Некорректные настройки генерации мира')
      }
      if (settings.seed.length > 128 || /[\r\n]/.test(settings.seed)) {
        throw new Error('Некорректное значение seed')
      }
      if (!/^[a-z0-9_.:-]{1,80}$/i.test(settings.type)) {
        throw new Error('Некорректный тип генерации мира')
      }
      patchServerPropertyValues(id, {
        'level-name': name,
        'level-seed': settings.seed,
        'level-type': settings.type,
        'generate-structures': String(settings.structures)
      })
      return { ok: true, active: name }
    }
  )

  ipcMain.handle('worlds:select', (_event, id: string, name: string) => {
    const server = getServer(id)
    validateWorldName(name)
    const target = join(server.dir, name)
    if (
      !existsSync(join(target, 'level.dat')) ||
      !lstatSync(target).isDirectory() ||
      lstatSync(target).isSymbolicLink()
    ) {
      throw new Error('Мир не найден или ещё не создан')
    }
    patchServerPropertyValues(id, { 'level-name': name })
    return { ok: true }
  })

  ipcMain.handle('worlds:remove', async (_event, id: string, name: string) => {
    const server = getServer(id)
    validateWorldName(name)
    if (sameWorldName(name, activeWorldName(id))) {
      throw new Error('Сначала выберите другой мир. Для текущего мира используйте «Пересоздать».')
    }
    const target = join(server.dir, name)
    if (
      !existsSync(join(target, 'level.dat')) ||
      !lstatSync(target).isDirectory() ||
      lstatSync(target).isSymbolicLink()
    ) {
      throw new Error('Мир не найден')
    }
    await shell.trashItem(target)
    return { ok: true }
  })

  ipcMain.handle('worlds:reset', async (_event, id: string) => {
    const server = getServer(id)
    const name = activeWorldName(id)
    validateWorldName(name)
    const target = join(server.dir, name)
    if (existsSync(join(target, 'level.dat'))) {
      const stats = lstatSync(target)
      if (stats.isSymbolicLink() || !stats.isDirectory())
        throw new Error('Небезопасный путь к миру')
      await shell.trashItem(target)
    }
    return { ok: true, active: name }
  })

  ipcMain.handle('worlds:datapack:add', async (_event, id: string) => {
    const server = getServer(id)
    const result = await dialog.showOpenDialog({
      properties: ['openFile'],
      filters: [{ name: 'Minecraft datapack', extensions: ['zip'] }]
    })
    if (result.canceled) return { ok: false, error: 'cancelled' }
    const sourcePath = result.filePaths[0]
    if (!sourcePath || !existsSync(sourcePath) || !statSync(sourcePath).isFile()) {
      throw new Error('Не удалось открыть выбранный датапак')
    }
    if (!(await readZipEntry(sourcePath, 'pack.mcmeta'))) {
      throw new Error('В ZIP-архиве не найден pack.mcmeta')
    }
    const targetDir = getDatapackDir(server.dir, activeWorldName(id))
    mkdirSync(targetDir, { recursive: true })
    const fileName = basename(sourcePath).replace(/[<>:"/\\|?*]/g, '_')
    if (!fileName || fileName.startsWith('.')) throw new Error('Некорректное имя датапака')
    const target = join(targetDir, fileName)
    if (pathExists(target)) throw new Error('Датапак с таким именем уже добавлен')
    copyFileSync(sourcePath, target)
    return { ok: true }
  })

  ipcMain.handle('worlds:datapack:remove', async (_event, id: string, name: string) => {
    const server = getServer(id)
    if (basename(name) !== name || !name.toLowerCase().endsWith('.zip')) {
      throw new Error('Некорректное имя датапака')
    }
    const target = join(getDatapackDir(server.dir, activeWorldName(id)), name)
    if (!existsSync(target) || !lstatSync(target).isFile() || lstatSync(target).isSymbolicLink()) {
      throw new Error('Датапак не найден')
    }
    await shell.trashItem(target)
    return { ok: true }
  })
}
