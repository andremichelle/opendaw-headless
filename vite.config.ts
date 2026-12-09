import {defineConfig} from "vite"
import {openDAW} from "@opendaw/studio-sdk/vite"
import {readFileSync} from "fs"
import {resolve} from "path"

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
        // Serves the SDK's runtime files (workers, WASM engine, stock plugins) under /opendaw in dev + preview,
        // emits them into the build, and sets the cross-origin isolation headers.
        openDAW()
    ]
})
