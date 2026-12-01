import type { PronunciationResult } from '../api'
import { normalize } from '../matcher'
import { PRON_MODEL } from '../models'
import { ctcGreedyDecode, scoreWords, tokenizeIpa } from './phonemes'

const SAMPLE_RATE = 16000
const MIN_SECONDS = 0.5
const isSpecial = (t: string): boolean => /^<.*>$/.test(t)

export type PronScorer = {
  /** null when there is nothing to grade: clip too short, nothing heard, or no phonemes for the words. */
  score(samples: Float32Array, expectedText: string): Promise<PronunciationResult | null>
  dispose(): Promise<void>
}

type Loaded = {
  heard(samples: Float32Array): Promise<string[]>
  vocab: Set<string>
  dispose(): Promise<void>
}

async function load(readVocab: () => Promise<Record<string, number>>): Promise<Loaded> {
  const { AutoModelForCTC, Wav2Vec2FeatureExtractor } = await import('@huggingface/transformers')
  const model = await AutoModelForCTC.from_pretrained(PRON_MODEL, { dtype: 'q8' })
  const extractor = await Wav2Vec2FeatureExtractor.from_pretrained(PRON_MODEL)
  const tokenToId = await readVocab()
  const idToToken: string[] = []
  for (const [t, id] of Object.entries(tokenToId)) idToToken[id] = t
  const blankId = tokenToId['<pad>'] ?? 0

  return {
    async heard(samples) {
      const { logits } = await model(await extractor(samples))
      const [, frames, vocabSize] = logits.dims as number[]
      return ctcGreedyDecode(
        logits.data as Float32Array,
        frames,
        vocabSize,
        idToToken,
        blankId
      ).filter((t) => !isSpecial(t))
    },
    vocab: new Set(idToToken.filter((t) => t && !isSpecial(t))),
    dispose: async () => void (await model.dispose())
  }
}

/** wav2vec2 phoneme scoring, loaded on first use. Where the model and vocab.json come from is up to the caller. */
export function createPronScorer(o: {
  /** Runs before every clip long enough to score: point transformers.js at its cache, or throw when the model is missing. */
  prepare(): Promise<void>
  readVocab(): Promise<Record<string, number>>
}): PronScorer {
  let loading: Promise<Loaded> | null = null
  return {
    async score(samples, expectedText) {
      if (samples.length < MIN_SECONDS * SAMPLE_RATE) return null
      await o.prepare()
      // A failed load is retried on the next call.
      const l = await (loading ??= load(o.readVocab).catch((e) => {
        loading = null
        throw e
      }))
      const heard = await l.heard(samples)
      if (heard.length === 0) return null
      const { phonemize } = await import('phonemizer')
      const expected: { word: string; phones: string[] }[] = []
      // Sequential: one espeak WASM instance underneath.
      for (const word of normalize(expectedText).split(' ').filter(Boolean)) {
        expected.push({
          word,
          phones: tokenizeIpa((await phonemize(word, 'en-us')).join(' '), l.vocab)
        })
      }
      return expected.some((w) => w.phones.length) ? scoreWords(expected, heard) : null
    },
    async dispose() {
      const l = await loading?.catch(() => null)
      loading = null
      await l?.dispose()
    }
  }
}
