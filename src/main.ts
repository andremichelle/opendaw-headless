// noinspection PointlessArithmeticExpressionJS

import {assert, isDefined, panic, Procedure, Progress, unitValue, UUID} from "@opendaw/lib-std"
import {AudioData, WavFile} from "@opendaw/lib-dsp"
import {Promises} from "@opendaw/lib-runtime"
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
    document.body.textContent = "booting..."
    await Workers.install(WorkersUrl)
    {
        const {status, error} = await Promises.tryCatch(testFeatures())
        if (status === "rejected") {
            document.querySelector("#preloader")?.remove()
            alert(`Could not test features (${error})`)
            return
        }
    }
    const audioContext = new AudioContext({latencyHint: 0})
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
            document.querySelector("#preloader")?.remove()
            alert("WASM engine unavailable")
            return
        }
        console.debug("WASM engine active")
    }
    {
        // Load the .odb bundle and serve its assets straight from memory: the loader managers decode the
        // bundled WAV / SF2 bytes on demand, so nothing is fetched from OPFS or the openDAW servers.
        document.body.textContent = "loading..."
        const bundle = await decodeBundle(await (await fetch(BUNDLE_URL)).arrayBuffer())
        console.debug(`bundle: ${bundle.samples.size} samples, ${bundle.soundfonts.size} soundfonts`)
        document.body.textContent = "ready..."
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
        project.engine.play()
        document.body.textContent = "playing..."
    }
    if (audioContext.state === "suspended") {
        window.addEventListener("click",
            async () => await audioContext.resume().then(() =>
                console.debug(`AudioContext resumed (${audioContext.state})`)), {capture: true, once: true})
    }
    document.querySelector("#preloader")?.remove()
})()