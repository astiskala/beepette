import { Mic, Square, Trash2, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { fitFile } from "../domain/allowed.ts";
import type { Chat } from "../domain/types.ts";
import { Waiting } from "./bits.tsx";
import { minutes } from "./format.ts";
import { canRecord, record, VOICE_TYPE, type Recording } from "./record.ts";
import { omit, useUi } from "./state.ts";
import { keepFiles } from "./tray.ts";
import { say } from "./notice.ts";
import { writingIn } from "./threads.ts";

/** The longest recording in seconds. An hour, so that one left running can't fill the memory. */
const LONGEST = 3600;

/** Shows whole seconds elapsed while recording, then puts the clip in the tray for review. */
export function VoiceButton({
    convo,
    chat,
    place,
    onRecording,
}: {
    convo: string;
    chat: Chat;
    place: string;
    /** From the first click until the recording is in the tray or gone. */
    onRecording: (on: boolean) => void;
}) {
    const now = useRef<Recording | undefined>(undefined);
    const [since, setSince] = useState<number>();
    const [seconds, setSeconds] = useState(0);
    const [waiting, setWaiting] = useState(false);
    const preparing = useUi((s) => s.preparingVoice[convo]);
    const fit = fitFile({ kind: "voice", name: "", mime: VOICE_TYPE }, chat.capabilities, place);
    const longest = Math.min(LONGEST, (fit.ok ? fit.rule.maxSeconds : undefined) ?? LONGEST);
    const left = useRef<AbortController | undefined>(undefined);

    // Leaving the chat must never leave the microphone on.
    useEffect(
        () => () => {
            left.current?.abort();
            now.current?.cancel();
            onRecording(false);
        },
        [onRecording],
    );
    useEffect(() => {
        if (since === undefined) return;
        const timer = setInterval(() => setSeconds((Date.now() - since) / 1000), 250);
        return () => clearInterval(timer);
    }, [since]);

    const reset = () => {
        now.current = undefined;
        setSince(undefined);
        setSeconds(0);
    };
    const start = async () => {
        left.current = new AbortController();
        const { signal } = left.current;
        setWaiting(true);
        onRecording(true);
        try {
            const recording = await record(signal);
            now.current = recording;
            void recording.ended.then(() => {
                if (!signal.aborted && now.current === recording) void stopAt.current();
            });
            setSince(Date.now());
        } catch {
            if (signal.aborted) return;
            onRecording(false);
            say("Beepette can't use the microphone. Allow it in your browser's site settings.");
        }
        setWaiting(false);
    };
    const finish = async () => {
        const recording = now.current;
        const signal = left.current?.signal;
        if (!recording) return;
        reset();
        useUi.setState((s) => ({ preparingVoice: { ...s.preparingVoice, [convo]: true } }));
        try {
            const voice = await recording.stop();
            if (voice) keepFiles(convo, [voice]);
            else if (writingIn(convo)) say("The recording was empty. Try recording again.");
        } catch {
            if (writingIn(convo)) say("This browser couldn't prepare the recording.");
        } finally {
            useUi.setState((s) => ({ preparingVoice: omit(s.preparingVoice, convo) }));
            if (!signal?.aborted) onRecording(false);
        }
    };

    const stopAt = useRef(finish);
    useEffect(() => void (stopAt.current = finish));
    useEffect(() => {
        if (since !== undefined && seconds >= longest) void stopAt.current();
    }, [since, seconds, longest]);

    if (preparing) {
        return (
            <span role="status" className="text-sm text-soft">
                <Waiting>Preparing voice message</Waiting>
            </span>
        );
    }
    if (waiting) {
        return (
            <span className="flex items-center gap-1 text-sm text-soft">
                <span role="status">
                    <Waiting>Waiting for the microphone</Waiting>
                </span>
                <button
                    type="button"
                    className="icon-btn"
                    aria-label="Cancel microphone request"
                    title="Cancel"
                    onClick={() => {
                        left.current?.abort();
                        setWaiting(false);
                        onRecording(false);
                    }}
                >
                    <X size={16} />
                </button>
            </span>
        );
    }
    // Shown only where it would arrive as a voice message, not as a file.
    if (since === undefined && (!canRecord() || !fit.ok || fit.kind !== "voice")) return null;
    if (since === undefined) {
        return (
            <button
                type="button"
                aria-label="Record a voice message"
                title="Record a voice message"
                onClick={() => void start()}
                className="icon-btn disabled:opacity-40"
            >
                <Mic size={17} />
            </button>
        );
    }
    return (
        <span className="flex items-center gap-1 text-sm">
            <span role="status" className={seconds > longest - 5 ? "font-medium text-danger" : "text-soft"}>
                Recording {minutes(Math.floor(seconds))}
            </span>
            <button
                type="button"
                className="icon-btn"
                aria-label="Discard recording"
                title="Discard"
                onClick={() => {
                    now.current?.cancel();
                    reset();
                    onRecording(false);
                }}
            >
                <Trash2 size={16} />
            </button>
            <button
                type="button"
                className="icon-btn text-danger!"
                aria-label="Stop recording"
                title="Stop"
                onClick={() => void finish()}
            >
                <Square size={16} />
            </button>
        </span>
    );
}
