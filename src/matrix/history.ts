import * as sdk from "matrix-js-sdk";
import type { MatrixClient, Room } from "matrix-js-sdk";

/** A chat that starts afresh this often in a row is catching up. The next try can wait for that. */
const TRIES = 3;

/**
 * Loads the page before the oldest message of a chat. The library's own way adds the page even if a long gap made the
 * chat start afresh meanwhile. The messages in the gap would then never be asked for.
 */
export async function loadOlder(client: MatrixClient, room: Room, size: number): Promise<void> {
    for (let i = 0; i < TRIES; i++) {
        const timeline = room.getLiveTimeline();
        const from = timeline.getPaginationToken(sdk.EventTimeline.BACKWARDS);
        if (from === null) return;
        const page = await client.createMessagesRequest(room.roomId, from, size, sdk.Direction.Backward);
        if (room.getLiveTimeline() !== timeline) continue;
        const map = client.getEventMapper();
        timeline.getState(sdk.EventTimeline.FORWARDS)?.setUnknownStateEvents((page.state ?? []).map(map));
        const [events, threaded, relations] = room.partitionThreadedEvents(page.chunk.map(map));
        client.processAggregatedTimelineEvents(room, events);
        room.addEventsToTimeline(events, true, true, timeline);
        client.processThreadEvents(room, threaded, true);
        for (const e of relations) room.relations.aggregateChildEvent(e);
        timeline.setPaginationToken(page.chunk.length ? (page.end ?? null) : null, sdk.EventTimeline.BACKWARDS);
        return;
    }
    throw new Error("The chat kept changing.");
}
