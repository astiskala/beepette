import type { MatrixEvent } from "matrix-js-sdk";
import { DecryptionFailureCode } from "matrix-js-sdk/lib/crypto-api";

const WAITING = "The key for this message hasn't reached this browser yet.";
/** For a failure that the library doesn't explain, or whose cause wouldn't help the person. */
const UNEXPLAINED = "This browser couldn't unlock it.";
/** Why a message can't be read, in words for the person. */
const REASONS: Partial<Record<DecryptionFailureCode, string>> = {
    [DecryptionFailureCode.MEGOLM_UNKNOWN_INBOUND_SESSION_ID]: WAITING,
    [DecryptionFailureCode.OLM_UNKNOWN_MESSAGE_INDEX]: WAITING,
    [DecryptionFailureCode.HISTORICAL_MESSAGE_NO_KEY_BACKUP]:
        "This was sent before you signed in here, and your account has no key backup.",
    // The library only starts to look in the backup as it reports these two, and doesn't say when it found nothing.
    [DecryptionFailureCode.HISTORICAL_MESSAGE_BACKUP_UNCONFIGURED]: WAITING,
    [DecryptionFailureCode.HISTORICAL_MESSAGE_WORKING_BACKUP]: WAITING,
    [DecryptionFailureCode.HISTORICAL_MESSAGE_USER_NOT_JOINED]: "This was sent before you joined.",
    [DecryptionFailureCode.MEGOLM_KEY_WITHHELD]: "The sender chose not to share the key with this browser.",
    [DecryptionFailureCode.MEGOLM_KEY_WITHHELD_FOR_UNVERIFIED_DEVICE]:
        "The sender only shares keys with verified devices.",
};

/** How votes and reactions refer to a message. That can be read while the rest is locked. */
const ABOUT_ANOTHER = ["m.reference", "m.annotation"];

/** Why something that failed to unlock can't be read. If it isn't a message, it goes away once it is unlocked. */
export function whyLocked(e: MatrixEvent): string {
    const reason = REASONS[e.decryptionFailureReason ?? DecryptionFailureCode.UNKNOWN_ERROR] ?? UNEXPLAINED;
    const isAbout = ABOUT_ANOTHER.includes(e.getRelation()?.rel_type ?? "");
    return isAbout ? `${reason} It may be a vote or a reaction instead of a message.` : reason;
}
