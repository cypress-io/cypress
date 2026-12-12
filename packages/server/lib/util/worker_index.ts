export const WORKER_INDEX_ENV = 'CYPRESS_WORKER_INDEX'

export const WORKER_COUNT_ENV = 'CYPRESS_INTERNAL_WORKER_COUNT'

export const WORKER_HOST_ID_ENV = 'CYPRESS_INTERNAL_WORKER_HOST_ID'

// the coordinator is worker 0
export const isSpawnedWorker = () => (process.env[WORKER_INDEX_ENV] ?? '0') !== '0'
