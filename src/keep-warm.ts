// Keep the CPU clock boosted so the audio/DSP threads are not parked on downclocked efficiency cores.
//
// A headless page is nearly idle between the tiny (~2.67ms) audio wakes, so macOS scales the CPU down and
// runs the same WASM DSP ~2-3x slower — which both inflates engine.cpuLoad AND narrows the real-time margin
// (risking underruns). openDAW studio never sees this because its constant 60fps UI keeps the machine on
// performance cores. Here we reproduce that pressure deliberately: one (or more) worker holding a core busy
// keeps the governor boosted. Verified: with this running engine.cpuLoad drops from ~90% to <20%.
//
// Cost is one busy core. Tune with `count` (more workers = stronger boost) or `dutyCycle` (< 1 spins part of
// the time to trade some boost for less waste; 1 = continuous, the proven setting).

export type KeepWarm = {readonly count: number; terminate(): void}

export const keepCpuWarm = ({count = 1, dutyCycle = 1}: {count?: number; dutyCycle?: number} = {}): KeepWarm => {
    const spin = Math.max(0, Math.min(1, dutyCycle))
    // Busy for `busyMs`, then Atomics-sleep for the rest of each 16ms window (skipped entirely when spin=1).
    const code = `
        const WINDOW_MS = 16
        const busyMs = ${spin} * WINDOW_MS
        const idle = new Int32Array(new SharedArrayBuffer(4))
        let acc = 0
        for (;;) {
            const until = performance.now() + busyMs
            while (performance.now() < until) {
                for (let i = 0; i < 1e5; i++) { acc += Math.sqrt(i * 1.000001) }
            }
            if (acc === Infinity) { acc = 0 } // defeat dead-code elimination
            const rest = WINDOW_MS - busyMs
            if (rest > 0) { Atomics.wait(idle, 0, 0, rest) }
        }
    `
    const url = URL.createObjectURL(new Blob([code], {type: "application/javascript"}))
    const workers = Array.from({length: Math.max(1, count)}, () => new Worker(url))
    URL.revokeObjectURL(url)
    console.debug(`keep-warm: ${workers.length} worker(s), dutyCycle ${spin} — holds the CPU clock up so ` +
        `engine.cpuLoad reflects real load (hardwareConcurrency=${navigator.hardwareConcurrency})`)
    return {count: workers.length, terminate: () => workers.forEach(worker => worker.terminate())}
}
