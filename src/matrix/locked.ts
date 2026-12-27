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
        "Verify this browser with your recovery key to read older messages.",
    [DecryptionFailureCode.HISTORICAL_MESSAGE_BACKUP_UNCONFIGURED]:
        "Verify this browser with your recovery key to read older messages.",
    [DecryptionFailureCode.HISTORICAL_MESSAGE_WORKING_BACKUP]: "Your key backup doesn't have the key for this message.",
    [DecryptionFailureCode.HISTORICAL_MESSAGE_USER_NOT_JOINED]: "This was sent before you joined.",
    [DecryptionFailureCode.MEGOLM_KEY_WITHHELD]: "The sender chose not to share the key with this browser.",
    [DecryptionFailureCode.MEGOLM_KEY_WITHHELD_FOR_UNVERIFIED_DEVICE]:
        "The sender only shares keys with verified devices. Verify this browser.",
};

/** Why a message that failed to unlock can't be read. */
export const whyLocked = (e: MatrixEvent): string =>
    REASONS[e.decryptionFailureReason ?? DecryptionFailureCode.UNKNOWN_ERROR] ?? UNEXPLAINED;
