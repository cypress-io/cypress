// Repeats the last frame for 1 second at the end of the video. Each frame only lasts until the
// next one arrives, so without this the final state of the run would flash by too fast to see.
export const FINAL_FRAME_HOLD_FILTER = 'tpad=stop_mode=clone:stop_duration=1'
