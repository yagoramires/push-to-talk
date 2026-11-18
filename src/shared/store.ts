import type { AppState, LoadResult, Profile } from './api'
import type { ProfileProgress } from './progress'
import { emptyState, isState } from './state'
import type { TextFs } from './text-fs'

export type Store = {
  load(): Promise<LoadResult>
  save(state: AppState): Promise<void>
}

/** state.json on a TextFs. recoveredFrom is the backup's path inside that TextFs. */
export function createStore(fs: TextFs): Store {
  const file = 'state.json'
  let queue: Promise<void> = Promise.resolve()

  return {
    async load() {
      const raw = await fs.read(file)
      if (raw === undefined) return { state: emptyState() }
      try {
        const parsed: unknown = JSON.parse(raw)
        if (isState(parsed)) return { state: parsed }
      } catch {
        // invalid JSON: fall through to backup
      }
      const backup = `state.corrupt-${Date.now()}.json`
      await fs.rename(file, backup)
      return { state: emptyState(), recoveredFrom: backup }
    },
    // Writes are chained so they never overlap; a failed write doesn't poison the queue.
    save(state) {
      const run = async (): Promise<void> => {
        await fs.write(`${file}.tmp`, JSON.stringify(state, null, 2))
        await fs.rename(`${file}.tmp`, file)
      }
      const p = queue.then(run)
      queue = p.catch(() => {})
      return p
    }
  }
}

/** The profiles and progress the app keeps, cached after the first load and saved through the store. */
export function createAppState(store: Store): {
  load(): Promise<LoadResult>
  createProfile(name: string): Promise<Profile>
  saveProgress(progress: ProfileProgress): Promise<void>
} {
  let state: AppState | null = null
  const current = async (): Promise<AppState> => (state ??= (await store.load()).state)

  return {
    async load() {
      const r = await store.load()
      state = r.state
      // Copy, so callers cannot mutate the cached state.
      return { ...r, state: structuredClone(r.state) }
    },
    async createProfile(name) {
      const trimmed = name.trim()
      if (!trimmed) throw new Error('Nome do perfil não pode ser vazio')
      const s = await current()
      const profile = {
        id: crypto.randomUUID(),
        name: trimmed,
        createdAt: new Date().toISOString()
      }
      s.profiles.push(profile)
      await store.save(s)
      return structuredClone(profile)
    },
    async saveProgress(progress) {
      const s = await current()
      if (!s.profiles.some((p) => p.id === progress.profileId))
        throw new Error(`Perfil desconhecido: ${progress.profileId}`)
      s.progress[progress.profileId] = structuredClone(progress)
      await store.save(s)
    }
  }
}
