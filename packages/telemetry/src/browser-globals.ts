import type { Attributes } from '@opentelemetry/api'
import type { Telemetry, TelemetryNoop } from './telemetry/index'

declare global {
  interface Window {
    __CYPRESS_TELEMETRY__?: { context: { context: { traceparent: string }, attributes: Attributes }, resources: Attributes, isVerbose: boolean }
    cypressTelemetrySingleton?: Telemetry | TelemetryNoop
  }
}
