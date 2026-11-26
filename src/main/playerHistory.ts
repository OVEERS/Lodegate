import { app } from 'electron'
import { join } from 'path'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'fs'

export interface PlayerHistoryEntry {
  name: string
  action: 'joined' | 'left'
  at: number
}

function historyPath(serverId: string): string {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(serverId)) {
    throw new Error('Некорректный идентификатор сервера')
  }
  return join(app.getPath('userData'), 'player-history', `${serverId}.json`)
}

export function readPlayerHistory(serverId: string): PlayerHistoryEntry[] {
  const file = historyPath(serverId)
  if (!existsSync(file)) return []
  const content = JSON.parse(readFileSync(file, 'utf-8')) as unknown
  if (!Array.isArray(content)) throw new Error('История игроков повреждена')
  return content as PlayerHistoryEntry[]
}

export function recordPlayerEvent(
  serverId: string,
  name: string,
  action: PlayerHistoryEntry['action']
): void {
  const file = historyPath(serverId)
  const entries = readPlayerHistory(serverId)
  entries.push({ name, action, at: Date.now() })
  mkdirSync(join(app.getPath('userData'), 'player-history'), { recursive: true })
  writeFileSync(file, JSON.stringify(entries.slice(-2000), null, 2), 'utf-8')
}
