import {
  createWriteStream,
  existsSync,
  lstatSync,
  mkdirSync,
  realpathSync,
  renameSync,
  rmSync
} from 'fs'
import { randomUUID } from 'crypto'
import { dirname, isAbsolute, relative, resolve, sep } from 'path'
import { pipeline } from 'stream/promises'
import yauzl from 'yauzl'
import yazl from 'yazl'

const MAX_ENTRY_SIZE = 512 * 1024 * 1024

function isInside(root: string, target: string): boolean {
  const rel = relative(root, target)
  return rel === '' || (!isAbsolute(rel) && rel !== '..' && !rel.startsWith('..' + sep))
}

function normalizeArchivePath(fileName: string): string {
  const normalized = fileName.replace(/\\/g, '/')
  if (
    !normalized ||
    normalized.startsWith('/') ||
    /^[a-z]:/i.test(normalized) ||
    normalized.includes('\0') ||
    normalized.split('/').some((part) => part === '..')
  ) {
    throw new Error(`В архиве обнаружен небезопасный путь: ${fileName}`)
  }
  return normalized.replace(/\/+$/, '')
}

export async function readZipEntry(
  archivePath: string,
  fileName: string,
  maxBytes = 2 * 1024 * 1024
): Promise<Buffer | null> {
  return new Promise((resolvePromise, rejectPromise) => {
    yauzl.open(
      archivePath,
      { lazyEntries: true, validateEntrySizes: true },
      (openError, zipFile) => {
        if (openError || !zipFile)
          return rejectPromise(openError ?? new Error('Не удалось открыть ZIP'))
        let settled = false
        const fail = (error: Error): void => {
          if (settled) return
          settled = true
          zipFile.close()
          rejectPromise(error)
        }
        zipFile.on('error', fail)
        zipFile.on('end', () => {
          if (settled) return
          settled = true
          resolvePromise(null)
        })
        zipFile.on('entry', (entry) => {
          if (entry.fileName !== fileName) {
            zipFile.readEntry()
            return
          }
          if (entry.uncompressedSize > maxBytes) {
            fail(new Error(`${fileName} слишком большой`))
            return
          }
          zipFile.openReadStream(entry, (streamError, stream) => {
            if (streamError || !stream) {
              fail(streamError ?? new Error(`Не удалось прочитать ${fileName}`))
              return
            }
            const chunks: Buffer[] = []
            let size = 0
            stream.on('data', (chunk: Buffer) => {
              size += chunk.length
              if (size > maxBytes) {
                stream.destroy(new Error(`${fileName} слишком большой`))
                return
              }
              chunks.push(chunk)
            })
            stream.on('error', fail)
            stream.on('end', () => {
              if (settled) return
              settled = true
              zipFile.close()
              resolvePromise(Buffer.concat(chunks))
            })
          })
        })
        zipFile.readEntry()
      }
    )
  })
}

export async function extractZipEntries(
  archivePath: string,
  destination: string,
  mapPath: (path: string) => string | null,
  maxTotalBytes = 2 * 1024 * 1024 * 1024,
  overwrite = true
): Promise<number> {
  mkdirSync(destination, { recursive: true })
  const root = realpathSync(destination)
  return new Promise((resolvePromise, rejectPromise) => {
    yauzl.open(
      archivePath,
      { lazyEntries: true, validateEntrySizes: true },
      (openError, zipFile) => {
        if (openError || !zipFile)
          return rejectPromise(openError ?? new Error('Не удалось открыть ZIP'))
        let total = 0
        let extracted = 0
        let settled = false
        const fail = (error: Error): void => {
          if (settled) return
          settled = true
          zipFile.close()
          rejectPromise(error)
        }
        zipFile.on('error', fail)
        zipFile.on('end', () => {
          if (settled) return
          settled = true
          resolvePromise(extracted)
        })
        zipFile.on('entry', (entry) => {
          let archiveName: string
          try {
            archiveName = normalizeArchivePath(entry.fileName)
          } catch (error) {
            fail(error instanceof Error ? error : new Error(String(error)))
            return
          }
          if (!archiveName || entry.fileName.endsWith('/')) {
            zipFile.readEntry()
            return
          }
          let targetName: string | null
          try {
            targetName = mapPath(archiveName)
          } catch (error) {
            fail(error instanceof Error ? error : new Error(String(error)))
            return
          }
          if (!targetName) {
            zipFile.readEntry()
            return
          }
          const unixMode = entry.externalFileAttributes >>> 16
          if ((unixMode & 0o170000) === 0o120000) {
            fail(new Error(`Символические ссылки в архивах не поддерживаются: ${archiveName}`))
            return
          }
          if (entry.uncompressedSize > MAX_ENTRY_SIZE) {
            fail(new Error(`Файл в архиве слишком большой: ${archiveName}`))
            return
          }
          total += entry.uncompressedSize
          if (total > maxTotalBytes) {
            fail(new Error('Распаковка превысит допустимый размер'))
            return
          }
          let normalizedTarget: string
          try {
            normalizedTarget = normalizeArchivePath(targetName)
          } catch (error) {
            fail(error instanceof Error ? error : new Error(String(error)))
            return
          }
          const target = resolve(root, ...normalizedTarget.split('/'))
          if (!isInside(root, target)) {
            fail(new Error(`Путь архива выходит за папку сервера: ${targetName}`))
            return
          }
          const parent = dirname(target)
          mkdirSync(parent, { recursive: true })
          const realParent = realpathSync(parent)
          if (!isInside(root, realParent)) {
            fail(new Error(`Путь архива выходит за папку сервера: ${targetName}`))
            return
          }
          if (existsSync(target) && lstatSync(target).isSymbolicLink()) {
            fail(new Error(`Нельзя перезаписать символическую ссылку: ${targetName}`))
            return
          }
          zipFile.openReadStream(entry, (streamError, stream) => {
            if (streamError || !stream) {
              fail(streamError ?? new Error(`Не удалось прочитать ${archiveName}`))
              return
            }
            const output = createWriteStream(target, {
              flags: overwrite ? 'w' : 'wx'
            })
            pipeline(stream, output)
              .then(() => {
                extracted++
                zipFile.readEntry()
              })
              .catch((error: unknown) =>
                fail(error instanceof Error ? error : new Error(String(error)))
              )
          })
        })
        zipFile.readEntry()
      }
    )
  })
}

export async function writeZip(
  destination: string,
  addFiles: (zipFile: yazl.ZipFile) => void
): Promise<void> {
  const temporary = `${destination}.${randomUUID()}.tmp`
  try {
    await new Promise<void>((resolvePromise, rejectPromise) => {
      const zipFile = new yazl.ZipFile()
      const output = createWriteStream(temporary, { flags: 'wx' })
      output.once('error', rejectPromise)
      output.once('close', resolvePromise)
      zipFile.outputStream.once('error', rejectPromise)
      zipFile.outputStream.pipe(output)
      try {
        addFiles(zipFile)
        zipFile.end()
      } catch (error) {
        output.destroy()
        rejectPromise(error)
      }
    })
    renameSync(temporary, destination)
  } catch (error) {
    if (existsSync(temporary)) rmSync(temporary, { force: true })
    throw error
  }
}
