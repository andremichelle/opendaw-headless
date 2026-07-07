// Decode an openDAW project BUNDLE (.odb) fully in memory. An .odb is a JSZip archive holding the project box
// graph (`project.od`) plus its assets under `samples/<uuid>/audio.wav` and `soundfonts/<uuid>/soundfont.sf2`.
// This keeps every asset as raw bytes in a Map keyed by UUID string, so the loader managers can serve them
// straight from memory — no OPFS, no network, no openDAW servers.
import {isDefined} from "@opendaw/lib-std"
import {ExternalLib} from "@opendaw/studio-core"

export type LoadedBundle = {
    project: ArrayBuffer
    samples: ReadonlyMap<string, ArrayBuffer>
    soundfonts: ReadonlyMap<string, ArrayBuffer>
}

export const decodeBundle = async (arrayBuffer: ArrayBuffer): Promise<LoadedBundle> => {
    const {status, value: JSZip, error} = await ExternalLib.JSZip()
    if (status === "rejected") {return Promise.reject(error)}
    const zip = await JSZip.loadAsync(arrayBuffer)
    const version = await zip.file("version")?.async("text")
    if (version !== "1") {return Promise.reject(new Error(`Unknown bundle version '${version}'`))}
    const projectFile = zip.file("project.od")
    if (!isDefined(projectFile)) {return Promise.reject(new Error("Bundle has no project.od"))}
    const project = await projectFile.async("arraybuffer")
    const samples = new Map<string, ArrayBuffer>()
    const soundfonts = new Map<string, ArrayBuffer>()
    const pending: Array<Promise<void>> = []
    const collect = (folderName: string, assetFile: string, target: Map<string, ArrayBuffer>): void => {
        const folder = zip.folder(folderName)
        if (!isDefined(folder)) {return}
        folder.forEach((relativePath, file) => {
            if (file.dir || !relativePath.endsWith(`/${assetFile}`)) {return}
            const key = relativePath.slice(0, relativePath.indexOf("/"))
            pending.push(file.async("arraybuffer").then(buffer => {target.set(key, buffer)}))
        })
    }
    collect("samples", "audio.wav", samples)
    collect("soundfonts", "soundfont.sf2", soundfonts)
    await Promise.all(pending)
    return {project, samples, soundfonts}
}
