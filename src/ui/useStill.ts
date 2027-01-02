import { wantsLessMotion } from "./look.ts";
import { useUi } from "./state.ts";

/** Whether a moving picture waits for a click, as the person or their device asked. */
export const useStill = (): boolean => {
    const autoplay = useUi((s) => s.autoplay);
    const motion = useUi((s) => s.motion);
    return !autoplay || wantsLessMotion(motion);
};
