import type { AiProgress } from './api'
import type { ModelFile } from './models'

/** Progress events of an AI setup run, the same on every platform. */
export function createProgress(onProgress: (p: AiProgress) => void): {
  /** Emits 0 now, then one event per whole percent: a 5 GB download yields ~100 messages, not one per chunk. */
  step(phase: AiProgress['phase'], message: string): (percent: number) => void
  done(): void
  fail(e: unknown): void
} {
  return {
    step(phase, message) {
      let last = -1
      const report = (p: number): void => {
        const percent = Math.floor(p)
        if (percent !== last) onProgress({ phase, percent: (last = percent), message })
      }
      report(0)
      return report
    },
    done: () => onProgress({ phase: 'done', percent: 100, message: 'IA pronta.' }),
    fail: (e) =>
      onProgress({
        phase: 'error',
        percent: 0,
        message: `Falha ao preparar a IA: ${e instanceof Error ? e.message : String(e)}`
      })
  }
}

/** A finished GGUF download must be within 1% of the size the model is known to have. */
export async function assertModelSize(
  size: number,
  m: ModelFile,
  discard: () => Promise<void>
): Promise<void> {
  if (Math.abs(size - m.bytes) <= m.bytes * 0.01) return
  await discard()
  throw new Error(`o arquivo do modelo veio com tamanho inesperado (${size} bytes)`)
}
