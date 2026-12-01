import type { Sample, Settings } from './api'
import type { TextFs } from './text-fs'

/** Folder of the saved samples inside the app's data folder. */
export const SAMPLES_DIR = 'amostras'

/** The wav name and the jsonl line for one sample; exerciseId comes from the renderer, so keep it a plain file name. */
export function sampleEntry(
  { exerciseId, mode, expected, hint, transcript, verdict }: Sample,
  at: Date
): { file: string; line: Omit<Sample, 'wav'> & { at: string; wav: string } } {
  const iso = at.toISOString()
  const file = `${iso.replace(/[:.]/g, '-')}-${exerciseId.replace(/[^\w#-]/g, '_')}.wav`
  return {
    file,
    line: { at: iso, exerciseId, mode, expected, hint, transcript, verdict, wav: file }
  }
}

/**
 * Opt-in voice samples (off by default: the app is shared between learners).
 * settings.json holds the switch; amostras/ holds <timestamp>-<exerciseId>.wav + amostras.jsonl.
 */
export function createSamples(fs: TextFs): {
  getSettings(): Promise<Settings>
  setSaveSamples(on: boolean): Promise<void>
  save(s: Sample): Promise<void>
  remove(): Promise<void>
} {
  const getSettings = async (): Promise<Settings> => {
    try {
      const raw = JSON.parse((await fs.read('settings.json')) ?? '') as Partial<Settings>
      return { saveSamples: raw.saveSamples === true }
    } catch {
      return { saveSamples: false } // missing or corrupt: stay off
    }
  }
  return {
    getSettings,
    setSaveSamples: (on) =>
      fs.write('settings.json', JSON.stringify({ saveSamples: on === true }, null, 2)),
    async save(s) {
      if (!(await getSettings()).saveSamples) return
      const { file, line } = sampleEntry(s, new Date())
      await fs.writeBytes(`${SAMPLES_DIR}/${file}`, s.wav)
      await fs.append(`${SAMPLES_DIR}/amostras.jsonl`, JSON.stringify(line) + '\n')
    },
    remove: () => fs.remove(SAMPLES_DIR)
  }
}
