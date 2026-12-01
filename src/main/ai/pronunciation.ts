import { existsSync } from 'node:fs'
import { readFile, rename, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { createPronScorer, type PronScorer } from '../../shared/ai/pronunciation'
import { modelsConfig } from './stt'
import { PRON_MODEL } from './tiers'

const modelFile = (cacheDir: string): string =>
  join(cacheDir, PRON_MODEL, 'onnx/model_quantized.onnx')
const vocabFile = (cacheDir: string): string => join(cacheDir, PRON_MODEL, 'vocab.json')
export const pronunciationModelReady = (cacheDir: string): boolean =>
  existsSync(modelFile(cacheDir)) && existsSync(vocabFile(cacheDir))

/** transformers.js never fetches vocab.json (no tokenizer.json in this repo), so we do it ourselves. */
export async function fetchVocab(cacheDir: string): Promise<void> {
  const vf = vocabFile(cacheDir)
  if (existsSync(vf)) return
  const res = await fetch(`https://huggingface.co/${PRON_MODEL}/resolve/main/vocab.json`)
  if (!res.ok) throw new Error(`vocab.json: HTTP ${res.status}`)
  await writeFile(`${vf}.part`, await res.text())
  await rename(`${vf}.part`, vf) // a half-written vocab.json must never look ready
}

export function createPronunciationScorer(): PronScorer {
  return createPronScorer({
    async prepare() {
      const { cacheDir, allowRemote } = modelsConfig()
      if (!allowRemote && !pronunciationModelReady(cacheDir)) {
        throw new Error(`Modelo de pronúncia não encontrado em ${cacheDir}`)
      }
      const { env } = await import('@huggingface/transformers')
      env.cacheDir = cacheDir
      env.allowRemoteModels = allowRemote
    },
    async readVocab() {
      const { cacheDir } = modelsConfig()
      await fetchVocab(cacheDir)
      return JSON.parse(await readFile(vocabFile(cacheDir), 'utf8'))
    }
  })
}
