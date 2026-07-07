// noinspection PointlessArithmeticExpressionJS

import {assert, isDefined, panic, Procedure, Progress, unitValue, UUID} from "@opendaw/lib-std"
import {AudioData, WavFile} from "@opendaw/lib-dsp"
import {Promises} from "@opendaw/lib-runtime"
import {AnimationFrame} from "@opendaw/lib-dom"
import {SampleMetaData, SoundfontMetaData} from "@opendaw/studio-adapters"
import {
    AudioWorklets,
    GlobalSampleLoaderManager,
    GlobalSoundfontLoaderManager,
    Project,
    SampleService,
    SoundfontService,
    Workers
} from "@opendaw/studio-core"
import {testFeatures} from "./features"
import {decodeBundle} from "./bundle"
import {UI} from "./ui"
import {keepCpuWarm} from "./keep-warm"

import WorkersUrl from "@opendaw/studio-core/workers-main.js?worker&url"
import {OPENDAW_SDK_VERSION} from "@opendaw/studio-sdk"
import {WasmEngine} from "@opendaw/studio-core-wasm"
import WasmProcessorUrl from "@opendaw/studio-core-wasm/wasm-processor.js?url"
import WasmOfflineWorkerUrl from "@opendaw/studio-core-wasm/wasm-offline-worker.js?worker&url"

(async () => {
    const BUNDLE_URL = "/OpenUp.odb"
    console.debug("openDAW -> headless")
    console.debug("openDAW SDK", OPENDAW_SDK_VERSION)
    console.debug("WorkersUrl", WorkersUrl)
    assert(crossOriginIsolated, "window must be crossOriginIsolated")
    console.debug("booting...")
    const ui = UI.create(OPENDAW_SDK_VERSION)
    ui.status("booting…", "boot")
    // Drive the global animation-frame pump: the engine worklet reads its telemetry (position, cpuLoad, …)
    // from a live-data stream inside AnimationFrame.add — without a running pump those values stay frozen.
    AnimationFrame.start(window)
    await Workers.install(WorkersUrl)
    {
        const {status, error} = await Promises.tryCatch(testFeatures())
        if (status === "rejected") {
            ui.status(`Could not test features (${error})`, "error")
            return
        }
    }
    // Hold the CPU clock up so the audio threads are not parked on downclocked efficiency cores (which would
    // inflate engine.cpuLoad and narrow the real-time margin). Costs one busy core; tune in keep-warm.ts.
    keepCpuWarm({count: 1})
    const audioContext = new AudioContext({sampleRate: 48000, latencyHint: 0})
    console.debug(`AudioContext state: ${audioContext.state}, sampleRate: ${audioContext.sampleRate}`)
    // WASM engine ONLY: install it and compile its worklet + modules. The TypeScript engine (processors.js)
    // is never installed, so it is never fetched or loaded — this app runs exclusively on the WASM engine.
    WasmEngine.install({
        processorUrl: WasmProcessorUrl,
        offlineWorkerUrl: WasmOfflineWorkerUrl,
        wasmUrl: "" // the vite middleware serves /wasm/engine.wasm + /wasm/plugins/*.wasm
    })
    {
        const ready = await WasmEngine.ensureReady(audioContext)
        if (!ready) {
            ui.status("WASM engine unavailable", "error")
            return
        }
        // Confirm the engine actually routes to WASM: EngineWorklet reads these two flags at construction and
        // boots the "engine-wasm-processor" only when BOTH are true (otherwise the unregistered TS
        // "engine-processor" would throw). Log them so it is verifiable at runtime, not just by inference.
        console.debug(`WASM engine active — enabled: ${WasmEngine.isEnabled()}, ready: ${WasmEngine.isReady()}`)
    }
    {
        // Load the .odb bundle and serve its assets straight from memory: the loader managers decode the
        // bundled WAV / SF2 bytes on demand, so nothing is fetched from OPFS or the openDAW servers.
        ui.status("loading…", "boot")
        const bundle = await decodeBundle(await (await fetch(BUNDLE_URL)).arrayBuffer())
        console.debug(`bundle: ${bundle.samples.size} samples, ${bundle.soundfonts.size} soundfonts`)
        ui.status("ready…", "ready")
        const sampleManager = new GlobalSampleLoaderManager({
            fetch: async (uuid: UUID.Bytes, _progress: Procedure<unitValue>): Promise<[AudioData, SampleMetaData]> => {
                const key = UUID.toString(uuid)
                const wav = bundle.samples.get(key)
                if (!isDefined(wav)) {return panic(`Sample ${key} not in bundle`)}
                const audio = WavFile.decodeFloats(wav)
                const meta: SampleMetaData = {
                    name: key, bpm: 120, duration: audio.numberOfFrames / audio.sampleRate,
                    sample_rate: audio.sampleRate, origin: "import"
                }
                return [audio, meta]
            }
        })
        const soundfontManager = new GlobalSoundfontLoaderManager({
            fetch: async (uuid: UUID.Bytes, _progress: Progress.Handler): Promise<[ArrayBuffer, SoundfontMetaData]> => {
                const key = UUID.toString(uuid)
                const sf2 = bundle.soundfonts.get(key)
                if (!isDefined(sf2)) {return panic(`Soundfont ${key} not in bundle`)}
                const meta: SoundfontMetaData = {
                    name: key,
                    size: sf2.byteLength,
                    url: "",
                    license: "",
                    origin: "import"
                }
                return [sf2, meta]
            }
        })
        // Construct AudioWorklets directly (bypassing AudioWorklets.createFor, which would addModule the TS
        // processors.js). The WASM engine processor is already registered by WasmEngine.ensureReady above.
        const audioWorklets = new AudioWorklets(audioContext)
        const sampleService = new SampleService(audioContext)
        const soundfontService = new SoundfontService()
        const project = await Project.loadAnyVersion({
            audioContext, sampleManager, soundfontManager, sampleService, soundfontService, audioWorklets
        }, bundle.project)
        project.startAudioWorklet()
        await project.engine.isReady()
        // Enable DSP load measurement: the audio thread only fills the perf buffer that drives `cpuLoad`
        // when this preference is on, so without it the CPU load telemetry stays at 0.
        project.engine.preferences.createMutableObservableValue("debug", "dspLoadMeasurement").setValue(true)
        // Start paused: the transport's play button starts playback (that click also resumes the AudioContext).
        ui.bindEngine(project.engine, audioContext.sampleRate)
    }
    if (audioContext.state === "suspended") {
        window.addEventListener("click",
            async () => await audioContext.resume().then(() =>
                console.debug(`AudioContext resumed (${audioContext.state})`)), {capture: true, once: true})
    }
})()