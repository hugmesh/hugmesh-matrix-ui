/**
 * How many values a face has. In a file of its own that imports nothing: the
 * face-track worker needs it, and whatever a worker imports is built into it. A
 * worker cannot load the site's shared Angular, so one import of it, however far
 * down, keeps the whole worker from starting.
 */
export const BLENDSHAPE_COUNT = 52;
