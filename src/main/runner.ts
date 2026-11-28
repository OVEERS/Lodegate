import { app, ipcMain, BrowserWindow } from 'electron'
import { spawn, execFile, ChildProcessWithoutNullStreams } from 'child_process'
import { cpus, totalmem } from 'os'
import { join } from 'path'
import { existsSync, readFileSync, writeFileSync } from 'fs'
import { loadServers, updateServer } from './servers'
import { buildLaunchArgs, formatCommand, resolveJava, sanitizeLaunch, targetOf } from './launch'
import { listInstalledJava } from './java'
import type { ServerStatus } from './types'
import { recordPlayerEvent } from './playerHistory'

interface Stats {
  ramMb: number
  cpu: number
  tps: number | null
}

interface Running {
  proc: ChildProcessWithoutNullStreams
  status: ServerStatus
  log: string[]
  players: Set<string>
  stats: Stats
  timer?: NodeJS.Timeout
  lastCpu?: { sec: number; at: number }
  sampling: boolean
  startedAt: number
  stopRequested: boolean
  stopCommand: string
  tpsTimer?: NodeJS.Timeout
  outputBuffer: string
}

const running = new Map<string, Running>()
const lastLogs = new Map<string, string[]>()
const crashCount = new Map<string, number>()
const restartTimers = new Map<string, NodeJS.Timeout>()
const MAX_LOG_LINES = 1000
const MAX_AUTO_RESTARTS = 3
const RESTART_DELAY_MS = 5000
const STABLE_UPTIME_MS = 5 * 60 * 1000
const CORES = cpus().length
const ANSI_ESCAPE = String.fromCharCode(27)
const ANSI_BEL = String.fromCharCode(7)
const ANSI_CSI_PATTERN = new RegExp(`${ANSI_ESCAPE}\\[[0-?]*[ -/]*[@-~]`, 'g')
const ANSI_OSC_PATTERN = new RegExp(
  `${ANSI_ESCAPE}\\][^${ANSI_BEL}]*(?:${ANSI_BEL}|${ANSI_ESCAPE}\\\\)`,
  'g'
)
let quitting = false

export function isServerActive(id: string): boolean {
  return running.has(id)
}

function sendAll(channel: string, payload: unknown): void {
  for (const win of BrowserWindow.getAllWindows()) {
    win.webContents.send(channel, payload)
  }
}

function setStatus(id: string, status: ServerStatus): void {
  const r = running.get(id)
  if (r) r.status = status
  sendAll('server:status', { id, status })
}

function sendPlayers(id: string): void {
  const r = running.get(id)
  sendAll('server:players', { id, players: r ? [...r.players] : [] })
}

function stripAnsiCodes(text: string): string {
  return text.replace(ANSI_CSI_PATTERN, '').replace(ANSI_OSC_PATTERN, '')
}

function pushLog(id: string, text: string): void {
  const r = running.get(id)
  const log = r?.log ?? lastLogs.get(id) ?? []
  if (!r) lastLogs.set(id, log)
  const lines = stripAnsiCodes(text)
    .split(/\r?\n/)
    .filter((l) => l.length > 0)
  for (const line of lines) {
    log.push(line)
    if (log.length > MAX_LOG_LINES) log.shift()

    if (r) {
      const joined = line.match(/: (\S+) joined the game/)
      const left = line.match(/: (\S+) left the game/)
      if (joined) {
        r.players.add(joined[1])
        try {
          recordPlayerEvent(id, joined[1], 'joined')
        } catch (error) {
          console.error(`Не удалось сохранить историю входа игрока ${joined[1]}`, error)
        }
        sendPlayers(id)
      } else if (left) {
        r.players.delete(left[1])
        try {
          recordPlayerEvent(id, left[1], 'left')
        } catch (error) {
          console.error(`Не удалось сохранить историю выхода игрока ${left[1]}`, error)
        }
        sendPlayers(id)
      }
    }
    sendAll('server:log', { id, line })
  }
}

function readMaxPlayers(dir: string): number {
  try {
    const file = join(dir, 'server.properties')
    if (existsSync(file)) {
      const m = readFileSync(file, 'utf-8').match(/^max-players\s*=\s*(\d+)/m)
      if (m) return Number(m[1])
    }
  } catch {
    /* игнорируем */
  }
  return 20
}

function sampleStats(id: string): void {
  const r = running.get(id)
  if (!r || r.sampling || !r.proc.pid) return
  r.sampling = true

  const cmd = `Get-Process -Id ${r.proc.pid} | Select-Object CPU,WorkingSet64 | ConvertTo-Json -Compress`
  execFile(
    'powershell',
    ['-NoProfile', '-NonInteractive', '-Command', cmd],
    { windowsHide: true },
    (err, stdout) => {
      const cur = running.get(id)
      if (!cur) return
      cur.sampling = false
      if (err) return

      try {
        const data = JSON.parse(stdout) as { CPU: number | null; WorkingSet64: number }
        const now = Date.now()
        let cpu = cur.stats.cpu
        if (cur.lastCpu && data.CPU !== null) {
          const dSec = data.CPU - cur.lastCpu.sec
          const dWall = (now - cur.lastCpu.at) / 1000
          if (dWall > 0) cpu = Math.max(0, Math.min(100, (dSec / dWall / CORES) * 100))
        }
        if (data.CPU !== null) cur.lastCpu = { sec: data.CPU, at: now }
        cur.stats = { ...cur.stats, ramMb: data.WorkingSet64 / 1024 / 1024, cpu }
        sendAll('server:stats', { id, ...cur.stats })
      } catch {
        /* пропускаем неудачный замер */
      }
    }
  )
}

function readServerPort(dir: string): number {
  try {
    const file = join(dir, 'server.properties')
    if (existsSync(file)) {
      const m = readFileSync(file, 'utf-8').match(/^server-port\s*=\s*(\d+)/m)
      const port = m ? Number(m[1]) : 25565
      if (Number.isInteger(port) && port > 0 && port <= 65535) return port
    }
  } catch {
    /* игнорируем */
  }
  return 25565
}

function isEulaAccepted(dir: string): boolean {
  const file = join(dir, 'eula.txt')
  if (!existsSync(file)) return false
  return /^\s*eula\s*=\s*true\s*$/im.test(readFileSync(file, 'utf-8'))
}

function writeEula(dir: string): void {
  const text =
    '# By changing the setting below to TRUE you are indicating your agreement to the Minecraft EULA (https://aka.ms/MinecraftEULA).\n' +
    'eula=true\n'
  writeFileSync(join(dir, 'eula.txt'), text, 'utf-8')
}

function cancelRestart(id: string): void {
  const timer = restartTimers.get(id)
  if (timer) {
    clearTimeout(timer)
    restartTimers.delete(id)
    pushLog(id, '[Lodegate] Автоперезапуск отменён')
  }
}

export function startServer(id: string): void {
  if (running.has(id)) throw new Error('Сервер уже запущен')

  const servers = loadServers()
  const server = servers.find((s) => s.id === id)
  if (!server) throw new Error('Сервер не найден')
  if (!server.installed) throw new Error('Сервер не установлен')
  if (server.core !== 'velocity' && !isEulaAccepted(server.dir)) {
    throw new Error('EULA_NOT_ACCEPTED')
  }
  if (server.core !== 'velocity') {
    const port = readServerPort(server.dir)
    const conflict = [...running.keys()]
      .filter((otherId) => otherId !== id)
      .map((otherId) => servers.find((candidate) => candidate.id === otherId))
      .find((other) => other && other.core !== 'velocity' && readServerPort(other.dir) === port)
    if (conflict) throw new Error(`PORT_CONFLICT:${port}:${conflict.name}`)
  }

  const launch = sanitizeLaunch(server.launch)
  const javaPath = resolveJava(server.javaPath, launch)
  if (!javaPath) {
    throw new Error(
      launch.javaMajor !== null
        ? `Java ${launch.javaMajor} не установлена`
        : 'Java не найдена, переустановите сервер'
    )
  }

  const args = buildLaunchArgs(server.minRamMb, server.maxRamMb, launch, targetOf(server))
  const proc = spawn(javaPath, args, { cwd: server.dir })
  const log: string[] = []
  lastLogs.set(id, log)
  const entry: Running = {
    proc,
    status: 'starting',
    log,
    players: new Set(),
    stats: { ramMb: 0, cpu: 0, tps: null },
    sampling: false,
    startedAt: Date.now(),
    stopRequested: false,
    stopCommand: server.core === 'velocity' ? 'shutdown' : 'stop',
    outputBuffer: ''
  }
  running.set(id, entry)
  setStatus(id, 'starting')

  entry.timer = setInterval(() => sampleStats(id), 3000)
  if (server.core === 'paper' || server.core === 'purpur') {
    entry.tpsTimer = setInterval(() => {
      if (running.get(id)?.status === 'running' && !proc.stdin.destroyed) proc.stdin.write('tps\n')
    }, 15000)
  }

  let portWarningReported = false
  const onData = (data: Buffer): void => {
    const text = data.toString('utf-8')
    const current = running.get(id)
    if (!current) {
      pushLog(id, text)
      return
    }

    const lines = (current.outputBuffer + text).split(/\r?\n/)
    current.outputBuffer = lines.pop() ?? ''
    for (const rawLine of lines) {
      const line = stripAnsiCodes(rawLine)
      const tpsLine = line.match(/TPS from last 1m,\s*5m,\s*15m:\s*([\d.]+)/i)
      const tps = tpsLine ? Number(tpsLine[1]) : NaN
      if (Number.isFinite(tps)) {
        current.stats = { ...current.stats, tps }
        sendAll('server:stats', { id, ...current.stats })
      }

      pushLog(id, line)
      if (
        server.core !== 'velocity' &&
        !portWarningReported &&
        /FAILED TO BIND TO PORT|Address already in use: bind/i.test(line)
      ) {
        portWarningReported = true
        pushLog(id, `[Lodegate] PORT_IN_USE:${readServerPort(server.dir)}`)
      }
      if (/\bDone \(/.test(line)) setStatus(id, 'running')
    }
  }
  proc.stdout.on('data', onData)
  proc.stderr.on('data', onData)

  proc.on('error', (err) => {
    pushLog(id, `[Lodegate] Не удалось запустить процесс: ${err.message}`)
  })

  proc.on('close', (code) => {
    const r = running.get(id)
    if (r?.outputBuffer) {
      pushLog(id, r.outputBuffer)
      r.outputBuffer = ''
    }
    pushLog(id, `[Lodegate] Процесс завершён, код ${code}`)
    if (r?.timer) clearInterval(r.timer)
    if (r?.tpsTimer) clearInterval(r.tpsTimer)
    if (r) lastLogs.set(id, r.log)

    const intentional = (r?.stopRequested ?? false) || quitting
    const uptime = r ? Date.now() - r.startedAt : 0
    let restartIn = false

    if (intentional || code === 0 || !launch.autoRestart) {
      crashCount.delete(id)
    } else {
      const done = uptime > STABLE_UPTIME_MS ? 0 : (crashCount.get(id) ?? 0)
      if (done >= MAX_AUTO_RESTARTS) {
        pushLog(id, '[Lodegate] Автоперезапуск остановлен: сервер падает слишком часто')
        crashCount.delete(id)
      } else {
        crashCount.set(id, done + 1)
        pushLog(
          id,
          `[Lodegate] Сервер упал (код ${code}). Автоперезапуск через ${RESTART_DELAY_MS / 1000} с (${done + 1}/${MAX_AUTO_RESTARTS})…`
        )
        restartIn = true
      }
    }

    running.delete(id)
    sendAll('server:players', { id, players: [] })
    sendAll('server:stats', { id, ramMb: 0, cpu: 0, tps: null })
    sendAll('server:status', { id, status: 'stopped' as ServerStatus })

    if (restartIn) {
      restartTimers.set(
        id,
        setTimeout(() => {
          restartTimers.delete(id)
          try {
            startServer(id)
          } catch (e) {
            pushLog(
              id,
              `[Lodegate] Автоперезапуск не удался: ${e instanceof Error ? e.message : e}`
            )
          }
        }, RESTART_DELAY_MS)
      )
    }
  })
}

export function stopServer(id: string): void {
  cancelRestart(id)
  const r = running.get(id)
  if (!r) return
  r.stopRequested = true
  setStatus(id, 'stopping')
  r.proc.stdin.write(r.stopCommand + '\n')

  setTimeout(() => {
    if (running.has(id)) {
      pushLog(id, '[Lodegate] Сервер не ответил на stop, завершаю принудительно')
      running.get(id)?.proc.kill()
    }
  }, 30000)
}

export function sendCommand(id: string, command: string): void {
  const r = running.get(id)
  if (!r) return
  r.proc.stdin.write(command + '\n')
}

export async function stopAllServers(): Promise<void> {
  for (const timer of restartTimers.values()) clearTimeout(timer)
  restartTimers.clear()
  const active = [...running.entries()]
  await Promise.all(
    active.map(async ([id, r]) => {
      r.stopRequested = true
      setStatus(id, 'stopping')
      try {
        r.proc.stdin.write(r.stopCommand + '\n')
      } catch (error) {
        pushLog(id, `[Lodegate] Не удалось отправить команду остановки: ${String(error)}`)
      }
      await new Promise<void>((resolve) => {
        if (!running.has(id)) return resolve()
        const timer = setTimeout(() => {
          if (running.has(id)) r.proc.kill()
          const killTimer = setTimeout(resolve, 5000)
          killTimer.unref()
        }, 30000)
        timer.unref()
        r.proc.once('close', () => {
          clearTimeout(timer)
          resolve()
        })
      })
    })
  )
}

export function registerRunnerIpc(): void {
  ipcMain.handle('server:start', (_e, id: string) => {
    try {
      cancelRestart(id)
      crashCount.delete(id) // ручной запуск сбрасывает счётчик сбоев
      startServer(id)
      return { ok: true }
    } catch (e) {
      return { ok: false, error: e instanceof Error ? e.message : String(e) }
    }
  })

  ipcMain.handle('server:stop', (_e, id: string) => {
    stopServer(id)
  })

  ipcMain.handle('server:command', (_e, id: string, command: string) => {
    sendCommand(id, command)
  })

  ipcMain.handle('server:state', (_e, id: string) => {
    const r = running.get(id)
    const server = loadServers().find((s) => s.id === id)
    return {
      status: (r?.status ?? 'stopped') as ServerStatus,
      log: r?.log ?? lastLogs.get(id) ?? [],
      players: r ? [...r.players] : [],
      stats: r?.stats ?? { ramMb: 0, cpu: 0, tps: null },
      maxPlayers: server ? readMaxPlayers(server.dir) : 20
    }
  })

  ipcMain.handle('server:eulaStatus', (_e, id: string) => {
    const server = loadServers().find((s) => s.id === id)
    if (!server) return false
    if (server.core === 'velocity') return true
    return isEulaAccepted(server.dir)
  })

  ipcMain.handle('server:acceptEula', (_e, id: string) => {
    const server = loadServers().find((s) => s.id === id)
    if (!server) return false
    writeEula(server.dir)
    return true
  })

  // ---- Параметры запуска ----

  ipcMain.handle('launch:info', () => ({
    javas: listInstalledJava(),
    totalRamMb: Math.round(totalmem() / 1024 / 1024)
  }))

  ipcMain.handle(
    'launch:preview',
    (_e, id: string, minRamMb: number, maxRamMb: number, raw: unknown) => {
      const server = loadServers().find((s) => s.id === id)
      if (!server) return ''
      const launch = sanitizeLaunch(raw as never)
      const java = resolveJava(server.javaPath, launch) ?? 'java'
      return formatCommand(java, buildLaunchArgs(minRamMb, maxRamMb, launch, targetOf(server)))
    }
  )

  ipcMain.handle(
    'launch:save',
    (_e, id: string, minRamMb: number, maxRamMb: number, raw: unknown) => {
      if (running.has(id)) return { ok: false, error: 'active' }
      if (!loadServers().some((s) => s.id === id)) return { ok: false, error: 'notFound' }
      const min = Math.round(Number(minRamMb))
      const max = Math.round(Number(maxRamMb))
      if (!Number.isFinite(min) || !Number.isFinite(max) || min < 256 || max < min) {
        return { ok: false, error: 'ramInvalid' }
      }
      updateServer(id, { minRamMb: min, maxRamMb: max, launch: sanitizeLaunch(raw as never) })
      return { ok: true }
    }
  )

  let allowQuit = false
  app.on('before-quit', (event) => {
    if (allowQuit || (!running.size && !restartTimers.size)) return
    event.preventDefault()
    if (quitting) return
    quitting = true
    void stopAllServers().then(() => {
      allowQuit = true
      app.quit()
    })
  })
}
