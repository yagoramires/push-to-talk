import { mkdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { app, ipcMain, shell, systemPreferences } from 'electron'
import type { AiStatus, AppApi, Sample, Tier } from '../shared/api'
import { createSamples, SAMPLES_DIR } from '../shared/samples'
import { createAppState, createStore } from '../shared/store'
import { transcribeClip } from '../shared/transcribe'
import { decodeWav } from '../shared/wav'
import { loadCourse } from './content/load-course'
import { configureModels, createTranscriber } from './ai/stt'
import { createPronunciationScorer } from './ai/pronunciation'
import { createFreeSpeakEvaluator } from './ai/freeSpeak'
import { detectHardware } from './ai/hardware'
import { createAiSetup, createDownloader } from './ai/setup'
import { LLM_BY_TIER, STT_BY_TIER } from './ai/tiers'
import { resourcePaths } from './self-check'
import { createNodeFs } from './node-fs'
import { getUpdate, installUpdate } from './update'

// Not over the generic invoke loop below: events, and what preload answers itself.
type Handlers = Omit<AppApi, 'setupAi' | 'onAiProgress' | 'onUpdate' | 'platform' | 'audioUrl'>

export function registerIpc(logPath: string): void {
  const userData = app.getPath('userData')
  const fs = createNodeFs(userData)
  const appState = createAppState(createStore(fs))
  const samples = createSamples(fs)
  const samplesDir = join(userData, SAMPLES_DIR)
  const { content: contentDir, benchmarkWav } = resourcePaths({
    packaged: app.isPackaged,
    resourcesPath: process.resourcesPath,
    appPath: app.getAppPath()
  })
  const modelsDir = join(userData, 'models')
  configureModels(modelsDir, false)
  const transcriber = createTranscriber()
  const pronunciation = createPronunciationScorer()
  const setup = createAiSetup({
    modelsDir,
    downloader: createDownloader(),
    detect: detectHardware,
    /** rtf = whisper time on the clip ÷ clip duration, after a warm-up run that loads the model */
    async benchmark() {
      const { samples, sampleRate } = decodeWav(new Uint8Array(await readFile(benchmarkWav)))
      const time = async (): Promise<number> => {
        const t0 = performance.now()
        const r = await transcriber.transcribe(samples)
        if (!r.ok) throw new Error(r.message)
        return (performance.now() - t0) / 1000
      }
      await time()
      return (await time()) / (samples.length / sampleRate)
    }
  })
  let aiStatus: Promise<AiStatus> = setup.status()
  let setupRun: Promise<AiStatus> | null = null
  let freeSpeak: { path: string; ev: ReturnType<typeof createFreeSpeakEvaluator> } | null = null

  const handlers: Handlers = {
    loadCourse: () => loadCourse(contentDir),
    async loadState() {
      const r = await appState.load()
      // The store names the backup inside userData; the person needs the full path.
      return r.recoveredFrom ? { ...r, recoveredFrom: join(userData, r.recoveredFrom) } : r
    },
    createProfile: appState.createProfile,
    saveProgress: appState.saveProgress,
    async ensureMic() {
      return process.platform === 'darwin'
        ? systemPreferences.askForMediaAccess('microphone')
        : true
    },
    async transcribe(wav: Uint8Array, expected?: string, hint?: string) {
      const { tier, pronunciationEnabled } = await aiStatus
      return transcribeClip(wav, expected, hint, {
        transcribe: (samples, prompt) =>
          transcriber.transcribe(samples, { model: tier ? STT_BY_TIER[tier] : undefined, prompt }),
        score: pronunciationEnabled ? pronunciation.score : undefined
      })
    },
    async evaluateFreeSpeak(input) {
      const { tier } = await aiStatus
      if (!tier) return { ok: false, reason: 'no-model', message: 'A IA ainda não foi preparada.' }
      const path = join(modelsDir, LLM_BY_TIER[tier].file)
      if (freeSpeak?.path !== path) {
        void freeSpeak?.ev.dispose()
        freeSpeak = { path, ev: createFreeSpeakEvaluator(path) }
      }
      return freeSpeak.ev.evaluate(input)
    },
    aiStatus: () => (aiStatus = setup.status()),
    async openLogs() {
      shell.showItemInFolder(logPath)
    },
    getSettings: () => samples.getSettings(),
    setSaveSamples: (on: boolean) => samples.setSaveSamples(on),
    saveSample: (sample: Sample) => samples.save(sample),
    async openSamples() {
      await mkdir(samplesDir, { recursive: true })
      const err = await shell.openPath(samplesDir)
      if (err) throw new Error(err)
    },
    deleteSamples: () => samples.remove(),
    getUpdate,
    installUpdate
  }

  for (const name of Object.keys(handlers) as (keyof typeof handlers)[]) {
    // Logs name, time and outcome only: arguments carry what the person said.
    ipcMain.handle(name, async (_event, ...args: unknown[]) => {
      const t0 = performance.now()
      try {
        const r = await (handlers[name] as (...a: unknown[]) => unknown)(...args)
        const fail = r && typeof r === 'object' && 'ok' in r && r.ok === false
        console.info(`ipc ${name} ${Math.round(performance.now() - t0)} ms`, fail ? r : '')
        return r
      } catch (e) {
        console.error(`ipc ${name} threw after ${Math.round(performance.now() - t0)} ms`, e)
        throw e
      }
    })
  }

  // Separate from the generic loop: progress goes back to the window that asked.
  ipcMain.handle(
    'setupAi',
    (e, tier?: Tier) =>
      (setupRun ??= (async () => {
        // Release the loaded GGUF first: switching tiers deletes the old file (locked on Windows).
        await freeSpeak?.ev.dispose()
        freeSpeak = null
        await transcriber.dispose() // the benchmark needs base; a tier switch may delete small

        console.info('setupAi start', tier ?? 'auto')
        let phase = ''
        const s = await setup.run(tier, (p) => {
          if (p.phase !== phase) console.info('setupAi phase', (phase = p.phase), p.message)
          if (!e.sender.isDestroyed()) e.sender.send('ai-progress', p)
        })
        aiStatus = Promise.resolve(s)
        return s
      })().finally(() => (setupRun = null)))
  )
}
