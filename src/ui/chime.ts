/** The notes of the chime: how high, and when they start in seconds. */
const NOTES = [
    { hertz: 660, at: 0 },
    { hertz: 880, at: 0.12 },
];
/** How long a note rings in seconds. */
const RING = 0.45;
/** How long to wait for the browser to allow sound, in milliseconds. */
const PATIENCE = 300;

let context: AudioContext | undefined;

/**
 * Plays two soft notes, made here so that nothing has to be loaded. Gives false if the browser allows no sound, which it
 * may until the person has clicked or typed in the page.
 */
export async function chime(): Promise<boolean> {
    try {
        context ??= new AudioContext();
        const audio = context;
        await Promise.race([audio.resume(), new Promise((r) => setTimeout(r, PATIENCE))]);
        if (audio.state !== "running") return false;
        for (const { hertz, at } of NOTES) {
            const start = audio.currentTime + at;
            const note = new OscillatorNode(audio, { frequency: hertz });
            const loudness = new GainNode(audio, { gain: 0 });
            loudness.gain.setValueAtTime(0, start);
            loudness.gain.linearRampToValueAtTime(0.12, start + 0.01);
            loudness.gain.exponentialRampToValueAtTime(0.001, start + RING);
            note.connect(loudness).connect(audio.destination);
            note.start(start);
            note.stop(start + RING);
        }
        return true;
    } catch {
        return false;
    }
}
