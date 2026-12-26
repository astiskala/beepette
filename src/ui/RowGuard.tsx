import { fault } from "../source/health.ts";
import type { ReactNode } from "react";
import { ErrorBoundary } from "react-error-boundary";

/** Keeps one message that can't be drawn from taking the whole page with it. When `of` changes, it is tried again. */
export const RowGuard = ({ of, children }: { of: unknown; children: ReactNode }) => (
    <ErrorBoundary
        onError={() => fault("render")}
        resetKeys={[of]}
        fallback={<p className="my-1 px-3 text-sm text-soft">This message can't be shown. Open it in Beeper.</p>}
    >
        {children}
    </ErrorBoundary>
);
