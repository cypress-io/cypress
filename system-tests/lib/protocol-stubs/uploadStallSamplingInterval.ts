// Matches DEFAULT_STREAM_SAMPLING_INTERVAL in packages/server/lib/cloud/protocol.ts, so upload stall
// detection behaves as it does for a protocol that doesn't set an interval. The stubs are bundled on
// their own, so they can't import the server's constant.
export const UPLOAD_STALL_SAMPLING_INTERVAL = 10000
