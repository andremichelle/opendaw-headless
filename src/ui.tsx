// Minimal telemetry UI, built with openDAW's lib-jsx. Replaces the old `document.body.textContent = "..."`
// status writes with a small centered panel: a status line (the current document state), a grid table of
// live engine telemetry, and transport controls (play/pause, stop).
import {Subscription, Terminator} from "@opendaw/lib-std"
import {PPQN} from "@opendaw/lib-dsp"
import {appendChildren, createElement, Inject} from "@opendaw/lib-jsx"
import {Engine} from "@opendaw/studio-core"
import "./styles/main.scss"

export type StatusState = "boot" | "ready" | "playing" | "error"

// A telemetry row binds a reactive cell to an engine observable; catchupAndSubscribe pushes the initial value
// and every change into the cell and returns the subscription that keeps it live.
type Metric = {
    readonly label: string
    readonly bind: (engine: Engine, cell: Inject.Value) => Subscription
}

const METRICS: ReadonlyArray<Metric> = [
    {label: "Playing", bind: (e, c) => e.isPlaying.catchupAndSubscribe(o => c.value = o.getValue() ? "yes" : "no")},
    {label: "Tempo", bind: (e, c) => e.bpm.catchupAndSubscribe(o => c.value = `${o.getValue().toFixed(1)} bpm`)},
    {label: "Position", bind: (e, c) => e.position.catchupAndSubscribe(o => c.value = formatPosition(o.getValue()))}
]

// engine.cpuLoad — the same metric studio's footer displays: the worst DSP block over the last second as a
// percentage of the per-block real-time budget, clamped to 100. Note it reads high when the machine is
// otherwise idle: macOS downclocks the audio threads, so the same DSP takes a larger fraction of the (now
// wall-clock-longer) budget. It converges to studio-like numbers under real load. Not a defect — a true meter.
const bindCpuLoad = (engine: Engine, cell: Inject.Value): Subscription =>
    engine.cpuLoad.catchupAndSubscribe(o => cell.value = `${Math.min(o.getValue(), 100).toFixed(0)} %`)

export class UI {
    static create(version: string): UI {return new UI(version)}

    readonly #lifecycle = new Terminator()
    readonly #statusRef = Inject.ref<HTMLDivElement>()
    readonly #statusText = Inject.value("")
    readonly #telemetryRef = Inject.ref<HTMLDivElement>()
    readonly #transportRef = Inject.ref<HTMLDivElement>()

    private constructor(version: string) {
        document.body.appendChild(
            <section className="panel">
                <header className="panel__head">
                    <h1 className="panel__title">openDAW · headless</h1>
                    <span className="panel__version">SDK {version}</span>
                </header>
                <div className="status" ref={this.#statusRef} data-state="boot">
                    <span className="status__text">{this.#statusText}</span>
                </div>
                <div className="telemetry" ref={this.#telemetryRef}/>
                <div className="transport" ref={this.#transportRef}/>
                <footer className="panel__credit">
                    <a href="https://music.opendaw.studio/track/b3c0b901b24"
                       target="_blank" rel="noopener noreferrer">“OpenUp” by Ilir Bajri</a>
                </footer>
            </section>
        )
    }

    // The status line — this is where the document state now goes.
    status(text: string, state: StatusState = "boot"): void {
        this.#statusText.value = text
        this.#statusRef.get().dataset.state = state
    }

    // Populate the grid table with the engine's live telemetry and wire up the transport controls.
    bindEngine(engine: Engine, sampleRate: number): void {
        const telemetry = this.#telemetryRef.get()
        appendChildren(telemetry, row("Sample rate", `${(sampleRate / 1000).toFixed(1)} kHz`))
        for (const {label, bind} of METRICS) {
            const cell = Inject.value("—")
            appendChildren(telemetry, row(label, cell))
            this.#lifecycle.own(bind(engine, cell))
        }
        const cpuCell = Inject.value("—")
        appendChildren(telemetry, row("CPU load", cpuCell))
        this.#lifecycle.own(bindCpuLoad(engine, cpuCell))
        appendChildren(this.#transportRef.get(), this.#buildTransport(engine))
        // Keep the status pill in sync with the transport state (starts paused).
        this.#lifecycle.own(engine.isPlaying.catchupAndSubscribe(o =>
            o.getValue() ? this.status("playing…", "playing") : this.status("paused", "ready")))
    }

    terminate(): void {this.#lifecycle.terminate()}

    #buildTransport(engine: Engine): HTMLElement {
        const glyph = Inject.value("▶")
        const playClass = Inject.classList("transport__btn", "transport__btn--play")
        this.#lifecycle.own(engine.isPlaying.catchupAndSubscribe(o => {
            const playing = o.getValue()
            glyph.value = playing ? "❚❚" : "▶"
            playClass.toggle("is-active", playing)
        }))
        return (
            <div className="transport__row">
                <button className={playClass} title="Play / Pause"
                        onclick={() => engine.isPlaying.getValue() ? engine.stop() : engine.play()}>{glyph}</button>
                <button className="transport__btn" title="Stop"
                        onclick={() => {engine.stop(); engine.setPosition(0)}}>■</button>
            </div>
        )
    }
}

// A label + value pair for the telemetry grid. `value` may be a static string or a reactive Inject.Value.
const row = (label: string, value: string | Inject.Value): Array<HTMLElement> => [
    <div className="telemetry__label">{label}</div>,
    <div className="telemetry__value">{value}</div>
]

// PPQN.toString renders bar.beat.semiquaver:ticks with no padding, so the string width changes as each field
// rolls over and the value visibly jumps. Zero-pad every field to a fixed width instead (bars → 3, ticks → 3;
// beat and semiquaver are always single-digit for 4/4).
const formatPosition = (pulses: number): string => {
    const {bars, beats, semiquavers, ticks} = PPQN.toParts(pulses | 0)
    const pad = (value: number, width: number): string => String(value).padStart(width, "0")
    return `${pad(bars + 1, 3)}.${beats + 1}.${semiquavers + 1}:${pad(ticks, 3)}`
}
