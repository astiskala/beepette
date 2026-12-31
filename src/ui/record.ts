/** @file Records voice messages, and turns them into the form that networks take. */

import type { Attached } from "./state.ts";

/** Samples per second. */
const RATE = 48_000;
/** The most bars in a waveform. */
const BARS = 64;
/** Bits per second. Plenty for a voice. */
const BITRATE = 32_000;
/**
 * How long to wait for the recorder to stop, in milliseconds. The encoding of a long clip comes later and may take
 * longer.
 */
const STOP_WAIT = 15_000;
/** The type of file that a voice message is. */
export const VOICE_TYPE = "audio/ogg; codecs=opus";

/** Whether this browser can record a voice message in the form that networks take. */
export const canRecord = (): boolean => "AudioEncoder" in window && "MediaRecorder" in window;

/** A recording under way. */
export interface Recording {
    /** Resolves when the browser ends capture, even if the person never pressed Stop. */
    ended: Promise<boolean>;
    /** Returns undefined if nothing was heard. */
    stop: () => Promise<Attached | undefined>;
    /** Turns the microphone off and drops what was recorded. */
    cancel: () => void;
}

/** Records from the microphone. Nothing leaves this browser until the person sends it. */
export async function record(left: AbortSignal): Promise<Recording> {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    let released = false;
    const silence = () => {
        if (released) return;
        released = true;
        for (const t of stream.getTracks()) t.stop();
    };
    try {
        // The person can take a while to allow it, and be somewhere else by then.
        left.throwIfAborted();
        return start(stream, silence);
    } catch (e) {
        silence();
        throw e;
    }
}

/** Records from a microphone that the person has allowed. `silence` turns it off. */
function start(stream: MediaStream, silence: () => void): Recording {
    const recorder = new MediaRecorder(stream);
    const parts: Blob[] = [];
    recorder.addEventListener("dataavailable", (e) => {
        if (e.data.size) parts.push(e.data);
    });
    const stopped = new Promise<boolean>((resolve) => {
        recorder.addEventListener("stop", () => resolve(true), { once: true });
        recorder.addEventListener("error", () => resolve(false), { once: true });
    });
    recorder.start();
    return {
        ended: stopped.finally(silence),
        cancel: silence,
        stop: async () => {
            // The final data event can arrive much later. Nothing more needs the microphone.
            try {
                if (recorder.state !== "inactive") recorder.stop();
            } finally {
                silence();
            }
            let timer: ReturnType<typeof setTimeout> | undefined;
            const timeout = new Promise<false>((resolve) => {
                timer = setTimeout(() => resolve(false), STOP_WAIT);
            });
            const complete = await Promise.race([stopped, timeout]);
            clearTimeout(timer);
            if (!complete) throw new Error("The recording did not finish.");
            return parts.length ? pack(new Blob(parts)) : undefined;
        },
    };
}

/** Re-encodes what the browser recorded into the form networks expect for voice messages. */
async function pack(raw: Blob): Promise<Attached | undefined> {
    const bytes = await raw.arrayBuffer();
    const context = new AudioContext({ sampleRate: RATE });
    let sound: AudioBuffer;
    try {
        sound = await context.decodeAudioData(bytes);
    } finally {
        void context.close();
    }
    if (!sound.length) return undefined;
    // This decoded buffer belongs only to this recording. Mix into its first channel in place.
    const mono = sound.getChannelData(0);
    for (let c = 1; c < sound.numberOfChannels; c++) {
        for (const [i, v] of sound.getChannelData(c).entries()) mono[i] = (mono[i] ?? 0) + v;
    }
    if (sound.numberOfChannels > 1) for (const [i, v] of mono.entries()) mono[i] = v / sound.numberOfChannels;
    const data = new Blob([await encode(mono)], { type: VOICE_TYPE });
    return {
        id: crypto.randomUUID(),
        info: {
            kind: "voice",
            name: "Voice message.ogg",
            mime: VOICE_TYPE,
            bytes: data.size,
            seconds: sound.duration,
            levels: levelsOf(mono),
        },
        data,
        url: URL.createObjectURL(data),
    };
}

/** Encodes one channel of sound as Opus in an Ogg file. The library is loaded the first time someone records. */
async function encode(mono: Float32Array<ArrayBuffer>): Promise<ArrayBuffer> {
    const { AudioSample, AudioSampleSource, BufferTarget, OggOutputFormat, Output, Quality } =
        await import("mediabunny");
    const target = new BufferTarget();
    const output = new Output({ format: new OggOutputFormat({ maximumPageDuration: 1 }), target });
    const source = new AudioSampleSource({ codec: "opus", quality: new Quality({ bitrate: BITRATE }) });
    output.addAudioTrack(source);
    try {
        await output.start();
        for (let at = 0; at < mono.length; at += RATE) {
            const sample = new AudioSample({
                data: mono.subarray(at, at + RATE),
                format: "f32",
                numberOfChannels: 1,
                sampleRate: RATE,
                timestamp: at / RATE,
            });
            try {
                await source.add(sample);
            } finally {
                sample.close();
            }
        }
        await output.finalize();
    } catch (e) {
        await output.cancel().catch(() => undefined);
        throw e;
    }
    if (!target.buffer) throw new Error("The recording did not finish.");
    return target.buffer;
}

/** The loudest moment of each slice, scaled so the loudest slice is full height. */
function levelsOf(mono: Float32Array): number[] {
    const step = Math.max(1, Math.ceil(mono.length / BARS));
    const peaks: number[] = [];
    for (let at = 0; at < mono.length; at += step) {
        peaks.push(mono.subarray(at, at + step).reduce((m, v) => Math.max(m, Math.abs(v)), 0));
    }
    const top = Math.max(...peaks, 0.01);
    return peaks.map((p) => p / top);
}
