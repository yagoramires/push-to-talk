import { PRON_MODEL } from '../models'

type TotalProgress = { status: string; progress?: number }

/**
 * Fills the transformers.js cache with a model (q8), reporting 0..100. The pronunciation model also needs
 * its vocab.json, which transformers.js never fetches: saveVocab runs last, so its presence means "complete".
 */
export async function downloadHfModel(
  repo: string,
  onPct: (p: number) => void,
  saveVocab: () => Promise<void>
): Promise<void> {
  // ESM-only package: dynamic import also works from the CJS main bundle.
  const { pipeline, AutoModelForCTC, Wav2Vec2FeatureExtractor } =
    await import('@huggingface/transformers')
  let pct = 0
  const progress_callback = (i: TotalProgress): void => {
    if (i.status === 'progress_total' && i.progress !== undefined)
      onPct((pct = Math.max(pct, i.progress)))
  }
  if (repo === PRON_MODEL) {
    const model = await AutoModelForCTC.from_pretrained(repo, { dtype: 'q8', progress_callback })
    await model.dispose()
    await Wav2Vec2FeatureExtractor.from_pretrained(repo, { progress_callback })
    await saveVocab()
  } else {
    const p = await pipeline('automatic-speech-recognition', repo, {
      dtype: 'q8',
      progress_callback
    })
    await p.dispose()
  }
  onPct(100)
}
