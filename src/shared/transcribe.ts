import type { PronunciationResult, TranscribeResult } from './api'
import { decodeWav } from './wav'

/**
 * One spoken answer, the same on every platform: decode, transcribe, then (when `score` is given and a
 * sentence was expected) attach the pronunciation score. The engines decide what "no model" means for them.
 */
export async function transcribeClip(
  wav: Uint8Array,
  expected: string | undefined,
  hint: string | undefined,
  engine: {
    transcribe(samples: Float32Array, prompt?: string): Promise<TranscribeResult>
    score?: (samples: Float32Array, expected: string) => Promise<PronunciationResult | null>
  }
): Promise<TranscribeResult> {
  let samples: Float32Array
  try {
    samples = decodeWav(wav).samples
  } catch (e) {
    return { ok: false, reason: 'failed', message: String(e) }
  }
  // A biased transcript cannot hide mispronunciations: pronunciation is scored from the audio below.
  const r = await engine.transcribe(samples, expected?.trim() || hint)
  if (!r.ok || !expected?.trim() || !engine.score) return r
  try {
    const p = await engine.score(samples, expected)
    return p ? { ...r, pronunciation: p } : r
  } catch (e) {
    console.warn('pronunciation failed', e) // guidance only: never fails the transcription
    return r
  }
}
