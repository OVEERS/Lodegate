import { ipcMain } from 'electron'
import { existsSync, lstatSync, readFileSync } from 'fs'
import { join } from 'path'
import { loadServers } from './servers'
import { isServerActive, sendCommand } from './runner'
import { readPlayerHistory } from './playerHistory'
import type { ServerConfig } from './types'

type PlayerListEntry = { uuid: string; name: string; [key: string]: unknown }

const USERNAME = /^[A-Za-z0-9_]{1,16}$/

function getServer(id: string): ServerConfig {
  const server = loadServers().find((item) => item.id === id)
  if (!server) throw new Error('Сервер не найден')
  if (server.core === 'velocity') throw new Error('Velocity не управляет игровыми игроками')
  return server
}

function readList<T>(dir: string, fileName: string): T[] {
  const file = join(dir, fileName)
  if (!existsSync(file)) return []
  const stats = lstatSync(file)
  if (stats.isSymbolicLink() || !stats.isFile()) {
    throw new Error(`Файл ${fileName} имеет небезопасный тип`)
  }
  const value = JSON.parse(readFileSync(file, 'utf-8')) as unknown
  if (!Array.isArray(value)) throw new Error(`Файл ${fileName} повреждён`)
  return value as T[]
}

export function registerPlayersIpc(): void {
  ipcMain.handle('players:list', (_event, id: string) => {
    const server = getServer(id)
    return {
      whitelist: readList<PlayerListEntry>(server.dir, 'whitelist.json'),
      operators: readList<PlayerListEntry>(server.dir, 'ops.json'),
      bans: readList<PlayerListEntry>(server.dir, 'banned-players.json'),
      history: readPlayerHistory(id)
    }
  })

  ipcMain.handle('players:action', (_event, id: string, action: string, rawName?: string) => {
    const server = getServer(id)
    if (!isServerActive(id)) throw new Error('Запустите сервер для управления игроками')
    const noNameActions = new Set(['whitelistOn', 'whitelistOff', 'whitelistReload'])
    const name = typeof rawName === 'string' ? rawName.trim() : ''
    if (!noNameActions.has(action) && !USERNAME.test(name)) {
      throw new Error('Введите корректный ник игрока')
    }

    const commands: Record<string, string> = {
      kick: `kick ${name}`,
      ban: `ban ${name}`,
      pardon: `pardon ${name}`,
      op: `op ${name}`,
      deop: `deop ${name}`,
      kill: `kill ${name}`,
      whitelistOn: 'whitelist on',
      whitelistOff: 'whitelist off',
      whitelistAdd: `whitelist add ${name}`,
      whitelistRemove: `whitelist remove ${name}`,
      whitelistReload: 'whitelist reload'
    }
    const command = commands[action]
    if (!command) throw new Error('Неизвестная команда управления игроками')
    sendCommand(id, command)
    return { ok: true, server: server.name }
  })
}
