/** @file The geometry of a photo that is enlarged and moved. */

/** A place on the screen, in pixels. */
export interface Point {
    x: number;
    y: number;
}
/** How far a photo is enlarged from fitting its space, and how far its middle was moved from the middle there. */
export interface Zoom extends Point {
    scale: number;
}
/** A size in pixels. */
interface Box {
    width: number;
    height: number;
}
/** How large the photo is, and the space it has. */
export interface Sizes {
    stage: Box;
    /** The photo as it fits, before it is enlarged. */
    picture: Box;
}

/** The whole photo, as large as its space allows. */
export const FIT: Zoom = { scale: 1, x: 0, y: 0 };
/** How many times a photo can be enlarged. */
export const MOST = 8;

/** Keeps a number between two others. */
const within = (value: number, least: number, most: number) => Math.min(Math.max(value, least), most);

/** Keeps the photo's edges from coming loose from the edges of its space. */
function held({ scale, x, y }: Zoom, { stage, picture }: Sizes): Zoom {
    const spareX = Math.max(0, (picture.width * scale - stage.width) / 2);
    const spareY = Math.max(0, (picture.height * scale - stage.height) / 2);
    // Adding zero turns -0 into 0.
    return { scale, x: within(x, -spareX, spareX) + 0, y: within(y, -spareY, spareY) + 0 };
}

/** Moves the photo, as far as its edges allow. */
export const moveBy = (zoom: Zoom, by: Point, sizes: Sizes): Zoom =>
    held({ ...zoom, x: zoom.x + by.x, y: zoom.y + by.y }, sizes);

/** Enlarges around a point, counted from the middle of the space, so what is under it stays there. */
export function zoomBy(zoom: Zoom, factor: number, at: Point, sizes: Sizes): Zoom {
    const scale = within(zoom.scale * factor, 1, MOST);
    const ratio = scale / zoom.scale;
    return held({ scale, x: at.x - (at.x - zoom.x) * ratio, y: at.y - (at.y - zoom.y) * ratio }, sizes);
}
