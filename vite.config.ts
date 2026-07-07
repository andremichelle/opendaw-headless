import {defineConfig, Plugin} from "vite"
import type {Connect} from "vite"
import crossOriginIsolation from "vite-plugin-cross-origin-isolation"
import {existsSync, readdirSync, readFileSync} from "fs"
import {relative, resolve} from "path"

// LOCAL SDK TESTING: this app installs the upcoming SDK from local tarballs (see scripts/pack-local-sdk.sh),
// so every @opendaw/* import resolves through node_modules exactly like a real npm consumer. No dist-aliasing.

// Serve/emit the wasm engine binaries (engine.wasm + device plugins) that ship INSIDE the installed
// @opendaw/studio-core-wasm package, matching the URL layout WasmEngine.install expects for wasmUrl ""
// (`/wasm/engine.wasm`, `/wasm/plugins/*.wasm`). Dev + preview serve them via middleware; production
// `vite build` copies them into dist/wasm so the build is self-contained (a real consumer must do the same).
const wasmEngineAssets = (): Plugin => {
    const dir = resolve(__dirname, "node_modules/@opendaw/studio-core-wasm/dist/wasm")
    const wasmFiles = (): ReadonlyArray<string> =>
        readdirSync(dir, {recursive: true, withFileTypes: true})
            .filter(entry => entry.isFile() && entry.name.endsWith(".wasm"))
            .map(entry => relative(dir, resolve(entry.parentPath, entry.name)))
    const middleware = (): Connect.NextHandleFunction => (req, res, next) => {
        const name = (req.url ?? "").split("?")[0].replace(/^\//, "")
        const file = resolve(dir, name)
        if (!file.startsWith(dir) || !file.endsWith(".wasm") || !existsSync(file)) {return next()}
        res.setHeader("Content-Type", "application/wasm")
        res.end(readFileSync(file))
    }
    return {
        name: "wasm-engine-assets",
        configureServer(server) {server.middlewares.use("/wasm", middleware())},
        configurePreviewServer(server) {server.middlewares.use("/wasm", middleware())},
        generateBundle() {
            for (const rel of wasmFiles()) {
                this.emitFile({
                    type: "asset",
                    fileName: `wasm/${rel.split("\\").join("/")}`,
                    source: readFileSync(resolve(dir, rel))
                })
            }
        }
    }
}

export default defineConfig({
    // openDAW's lib-jsx uses its own `createElement` factory (see tsconfig jsxFactory); mirror it here so
    // esbuild transforms .tsx the same way. `Frag` is lib-jsx's fragment helper.
    esbuild: {
        jsxFactory: "createElement",
        jsxFragment: "Frag"
    },
    resolve: {
        alias: [
            {find: "@", replacement: resolve(__dirname, "./src")}
        ]
    },
    server: {
        port: 8080,
        host: "localhost",
        https: {
            key: readFileSync("localhost-key.pem"),
            cert: readFileSync("localhost.pem")
        },
        headers: {
            "Cross-Origin-Opener-Policy": "same-origin",
            "Cross-Origin-Embedder-Policy": "require-corp"
        },
        fs: {
            allow: [".."]
        }
    },
    plugins: [
        wasmEngineAssets(),
        crossOriginIsolation()
    ]
})
