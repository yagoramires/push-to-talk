import { expect, test, vi } from 'vitest'
import { encodeWav } from '../../src/shared/wav'
import { transcribeClip } from '../../src/shared/transcribe'

const wav = encodeWav(new Float32Array(16000), 16000)
const heard = { ok: true as const, text: 'hello' }
const pron = { score: 80, words: [] }

test('a wav that cannot be decoded fails without calling the engine', async () => {
  const transcribe = vi.fn()
  const r = await transcribeClip(new Uint8Array([1, 2, 3]), 'hello', undefined, { transcribe })
  expect(r).toMatchObject({ ok: false, reason: 'failed' })
  expect(transcribe).not.toHaveBeenCalled()
})

test('the expected sentence (or the hint) is the decoding prompt', async () => {
  const transcribe = vi.fn().mockResolvedValue(heard)
  await transcribeClip(wav, ' hello ', 'hint', { transcribe })
  expect(transcribe.mock.calls[0][1]).toBe('hello')
  await transcribeClip(wav, undefined, 'hint', { transcribe })
  expect(transcribe.mock.calls[1][1]).toBe('hint')
})

test('pronunciation is scored only for an expected sentence, and never fails the transcript', async () => {
  const transcribe = vi.fn().mockResolvedValue(heard)
  const score = vi.fn().mockResolvedValue(pron)
  expect(await transcribeClip(wav, 'hello', undefined, { transcribe, score })).toEqual({
    ...heard,
    pronunciation: pron
  })
  expect(await transcribeClip(wav, undefined, 'hint', { transcribe, score })).toEqual(heard)
  expect(await transcribeClip(wav, 'hello', undefined, { transcribe })).toEqual(heard)

  vi.spyOn(console, 'warn').mockImplementation(() => {})
  score.mockRejectedValue(new Error('boom'))
  expect(await transcribeClip(wav, 'hello', undefined, { transcribe, score })).toEqual(heard)
})

test('an engine failure is returned as is, with no scoring', async () => {
  const failed = { ok: false as const, reason: 'no-model' as const, message: 'x' }
  const score = vi.fn()
  const r = await transcribeClip(wav, 'hello', undefined, {
    transcribe: async () => failed,
    score
  })
  expect(r).toBe(failed)
  expect(score).not.toHaveBeenCalled()
})
