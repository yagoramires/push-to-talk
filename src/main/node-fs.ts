import { appendFile, mkdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import type { TextFs } from '../shared/text-fs'

/** TextFs on a folder of the real disk. */
export function createNodeFs(root: string): TextFs {
  const at = (path: string): string => join(root, path)
  const mkdirOf = (path: string): Promise<string | undefined> =>
    mkdir(dirname(at(path)), { recursive: true })
  return {
    async read(path) {
      try {
        return await readFile(at(path), 'utf8')
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code === 'ENOENT') return undefined
        throw e
      }
    },
    async write(path, data) {
      await mkdirOf(path)
      await writeFile(at(path), data)
    },
    async append(path, data) {
      await mkdirOf(path)
      await appendFile(at(path), data)
    },
    async writeBytes(path, data) {
      await mkdirOf(path)
      await writeFile(at(path), data)
    },
    async rename(from, to) {
      await mkdirOf(to)
      await rename(at(from), at(to))
    },
    remove: (path) => rm(at(path), { recursive: true, force: true }),
    async size(path) {
      try {
        return (await stat(at(path))).size
      } catch {
        return undefined
      }
    },
    uri: async (path) => pathToFileURL(at(path)).href
  }
}
