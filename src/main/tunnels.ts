import { ipcMain } from 'electron'
import { lookup } from 'node:dns/promises'
import { isIP } from 'node:net'
import { networkInterfaces } from 'node:os'
import type { Gateway, PortMapping } from '@achingbrain/nat-port-mapper'

interface ActiveMapping {
  gateway: Gateway
  mapping: PortMapping
}

const activeMappings = new Map<number, ActiveMapping>()
const activeOperations = new Set<Promise<unknown>>()
const pendingMappings = new Set<number>()
const pendingUnmappings = new Set<number>()
const MAPPING_TTL_MS = 10 * 60 * 1000
let shuttingDown = false

function validatePort(value: unknown): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 1 || value > 65535) {
    throw new Error('INVALID_PORT')
  }
  return value
}

async function getExternalIp(): Promise<string> {
  let response: Response
  try {
    response = await fetch('https://api.ipify.org?format=json', {
      signal: AbortSignal.timeout(10000)
    })
  } catch (error) {
    console.error('Не удалось получить внешний IP-адрес', error)
    throw new Error('EXTERNAL_IP_FAILED', { cause: error })
  }
  if (!response.ok) {
    console.error(`Сервис внешнего IP вернул HTTP ${response.status}`)
    throw new Error('EXTERNAL_IP_FAILED')
  }

  let body: unknown
  try {
    body = await response.json()
  } catch (error) {
    console.error('Сервис внешнего IP вернул некорректный ответ', error)
    throw new Error('EXTERNAL_IP_FAILED', { cause: error })
  }
  if (
    !body ||
    typeof body !== 'object' ||
    !('ip' in body) ||
    typeof body.ip !== 'string' ||
    isIP(body.ip) === 0
  ) {
    throw new Error('EXTERNAL_IP_FAILED')
  }
  return body.ip
}

function getLocalIp(): string | null {
  const candidates = Object.entries(networkInterfaces()).flatMap(([name, addresses]) =>
    (addresses ?? [])
      .filter((entry) => entry.family === 'IPv4' && !entry.internal)
      .filter((entry) => {
        const parts = entry.address.split('.').map(Number)
        return (
          parts.length === 4 &&
          (parts[0] === 10 ||
            (parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31) ||
            (parts[0] === 192 && parts[1] === 168))
        )
      })
      .map((entry) => ({
        address: entry.address,
        virtual: /virtual|vmware|virtualbox|hyper-v|wsl|docker/i.test(name)
      }))
  )

  return (
    candidates.find((candidate) => !candidate.virtual)?.address ?? candidates[0]?.address ?? null
  )
}

export async function verifyPublicEndpoint(host: string): Promise<void> {
  if (isIP(host) === 0 && !host.includes('.')) {
    throw new Error('PUBLIC_HOST_DOMAIN_REQUIRED')
  }

  const publicIp = await getExternalIp()
  let addresses: { address: string; family: number }[]
  try {
    addresses = await lookup(host, { all: true, verbatim: true })
  } catch (error) {
    console.error(`Не удалось проверить DNS публичного адреса ${host}`, error)
    throw new Error('PUBLIC_HOST_DNS_FAILED', { cause: error })
  }

  if (addresses.length === 0 || addresses.some(({ address }) => address !== publicIp)) {
    throw new Error('PUBLIC_HOST_NOT_RELAY')
  }
}

async function checkExternalPort(
  portValue: unknown,
  shareAddress: unknown
): Promise<{ ip: string; online: boolean }> {
  const port = validatePort(portValue)
  if (shareAddress !== true) throw new Error('CONSENT_REQUIRED')
  const ip = await getExternalIp()
  const address = isIP(ip) === 6 ? `[${ip}]:${port}` : `${ip}:${port}`
  let response: Response
  try {
    response = await fetch(
      `https://api.mcstatus.io/v2/status/java/${encodeURIComponent(address)}?query=false&timeout=5`,
      { signal: AbortSignal.timeout(10000) }
    )
  } catch (error) {
    console.error('Не удалось проверить доступность сервера извне', error)
    throw new Error('PORT_CHECK_FAILED', { cause: error })
  }
  if (!response.ok) {
    console.error(`Сервис проверки порта вернул HTTP ${response.status}`)
    throw new Error('PORT_CHECK_FAILED')
  }

  let body: unknown
  try {
    body = await response.json()
  } catch (error) {
    console.error('Сервис проверки порта вернул некорректный ответ', error)
    throw new Error('PORT_CHECK_FAILED', { cause: error })
  }
  if (
    !body ||
    typeof body !== 'object' ||
    !('online' in body) ||
    typeof body.online !== 'boolean'
  ) {
    throw new Error('PORT_CHECK_FAILED')
  }
  return { ip, online: body.online }
}

async function mapThroughGateway(port: number): Promise<PortMapping> {
  const { upnpNat } = await import('@achingbrain/nat-port-mapper')
  const client = upnpNat()
  let foundGateway = false
  let mappingFailed = false

  try {
    for await (const gateway of client.findGateways({ signal: AbortSignal.timeout(10000) })) {
      foundGateway = true
      try {
        for await (const mapping of gateway.mapAll(port, {
          externalPort: port,
          protocol: 'tcp',
          description: 'Lodegate Minecraft server',
          ttl: MAPPING_TTL_MS,
          autoRefresh: true,
          refreshThreshold: 60000
        })) {
          activeMappings.set(port, { gateway, mapping })
          return mapping
        }
      } catch (error) {
        mappingFailed = true
        console.error(`Не удалось пробросить TCP-порт ${port} через UPnP`, error)
      }
      try {
        await gateway.stop()
      } catch (error) {
        console.error('Не удалось очистить неудачную попытку UPnP-проброса', error)
      }
    }
  } catch (error) {
    if (foundGateway) mappingFailed = true
    console.error('Не удалось обнаружить UPnP-шлюз', error)
  }

  if (mappingFailed) throw new Error('UPNP_MAPPING_FAILED')
  if (!foundGateway) throw new Error('UPNP_GATEWAY_NOT_FOUND')
  throw new Error('UPNP_MAPPING_FAILED')
}

async function createPortMapping(
  portValue: unknown,
  allowRouterChange: unknown
): Promise<PortMapping> {
  const port = validatePort(portValue)
  if (allowRouterChange !== true) throw new Error('CONSENT_REQUIRED')
  if (shuttingDown) throw new Error('TUNNELS_SHUTTING_DOWN')
  if (activeMappings.has(port) || pendingMappings.has(port)) {
    throw new Error('PORT_ALREADY_MAPPED')
  }

  const operation = mapThroughGateway(port)
  pendingMappings.add(port)
  activeOperations.add(operation)
  try {
    return await operation
  } finally {
    activeOperations.delete(operation)
    pendingMappings.delete(port)
  }
}

async function removePortMapping(portValue: unknown): Promise<void> {
  const port = validatePort(portValue)
  if (shuttingDown) throw new Error('TUNNELS_SHUTTING_DOWN')
  if (pendingUnmappings.has(port)) throw new Error('PORT_MAPPING_NOT_FOUND')
  const active = activeMappings.get(port)
  if (!active) throw new Error('PORT_MAPPING_NOT_FOUND')

  const operation = (async () => {
    await active.gateway.stop()
    activeMappings.delete(port)
  })()
  pendingUnmappings.add(port)
  activeOperations.add(operation)
  try {
    await operation
  } finally {
    activeOperations.delete(operation)
    pendingUnmappings.delete(port)
  }
}

export async function cleanupTunnelMappings(): Promise<void> {
  shuttingDown = true
  await Promise.allSettled([...activeOperations])
  const entries = [...activeMappings.entries()]
  const failures: unknown[] = []
  for (const [port, active] of entries) {
    try {
      await active.gateway.stop()
      activeMappings.delete(port)
    } catch (error) {
      failures.push(error)
      console.error(`Не удалось удалить UPnP-проброс порта ${port}`, error)
    }
  }
  if (failures.length > 0) throw new Error('UPNP_CLEANUP_FAILED')
}

export function registerTunnelsIpc(): void {
  ipcMain.handle('tunnels:externalIp', () => getExternalIp())
  ipcMain.handle('tunnels:localIp', () => getLocalIp())
  ipcMain.handle('tunnels:checkPort', (_event, port: unknown, shareAddress: unknown) =>
    checkExternalPort(port, shareAddress)
  )
  ipcMain.handle('tunnels:mapPort', (_event, port: unknown, allowRouterChange: unknown) =>
    createPortMapping(port, allowRouterChange)
  )
  ipcMain.handle('tunnels:unmapPort', (_event, port: unknown) => removePortMapping(port))
  ipcMain.handle('tunnels:state', () => [...activeMappings.values()].map(({ mapping }) => mapping))
}
