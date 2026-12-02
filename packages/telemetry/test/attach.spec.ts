// @ts-expect-error - stub window, which does not exist in the Node test environment
global.window = {}

import { describe, it, expect, vi, afterEach } from 'vitest'
import type { Span } from '@opentelemetry/api'
import type { TelemetryNoop } from '../src/telemetry/index'

const OTEL_PACKAGES = [
  '@opentelemetry/api',
  '@opentelemetry/core',
  '@opentelemetry/resources',
  '@opentelemetry/sdk-trace-base',
  '@opentelemetry/sdk-trace-web',
  '@opentelemetry/semantic-conventions',
]

// The attach entry exists to keep the OpenTelemetry SDK out of the bundles that
// import it, so loading it must not evaluate any @opentelemetry package. Type
// imports are erased and never reach these factories.
for (const name of OTEL_PACKAGES) {
  vi.doMock(name, () => {
    throw new Error(`src/attach.ts must not import ${name} at runtime`)
  })
}

const { telemetry } = await import('../src/attach')

for (const name of OTEL_PACKAGES) {
  vi.doUnmock(name)
}

const createSpan = (): Span => {
  const span: Span = {
    spanContext: () => ({ traceId: 'a14c8519972996a2a0748f2c8db5a775', spanId: '4ad8bd26672a01b0', traceFlags: 1 }),
    setAttribute: () => span,
    setAttributes: () => span,
    addEvent: () => span,
    setStatus: () => span,
    updateName: () => span,
    end: () => {},
    isRecording: () => true,
    recordException: () => {},
  }

  return span
}

const createSingleton = (): TelemetryNoop => {
  return {
    startSpan: vi.fn(() => undefined),
    getSpan: vi.fn(() => undefined),
    findActiveSpan: vi.fn(() => undefined),
    endActiveSpanAndChildren: vi.fn(),
    getActiveContextObject: vi.fn(() => ({})),
    getResources: vi.fn(() => ({})),
    shutdown: vi.fn(() => Promise.resolve()),
    getExporter: vi.fn(() => undefined),
    setRootContext: vi.fn(),
  }
}

describe('attach', () => {
  afterEach(() => {
    delete window.cypressTelemetrySingleton
  })

  describe('without a singleton on window', () => {
    it('makes every call a no-op', () => {
      expect(telemetry.startSpan({ name: 'cypress:app' })).toBeUndefined()
      expect(telemetry.getSpan('cypress:app')).toBeUndefined()
      expect(telemetry.findActiveSpan(() => true)).toBeUndefined()
      expect(() => telemetry.endActiveSpanAndChildren()).not.toThrow()
      expect(telemetry.getActiveContextObject()).toEqual({})
    })
  })

  describe('with a singleton on window', () => {
    it('forwards each call to it', () => {
      const span = createSpan()
      const context = { context: { traceparent: '00-a14c8519972996a2a0748f2c8db5a775-4ad8bd26672a01b0-01' } }
      const singleton = createSingleton()
      const findFn = () => true

      vi.mocked(singleton.startSpan).mockReturnValue(span)
      vi.mocked(singleton.getSpan).mockReturnValue(span)
      vi.mocked(singleton.findActiveSpan).mockReturnValue(span)
      vi.mocked(singleton.getActiveContextObject).mockReturnValue(context)

      window.cypressTelemetrySingleton = singleton

      expect(telemetry.startSpan({ name: 'cypress:app', active: true })).toBe(span)
      expect(singleton.startSpan).toHaveBeenCalledWith({ name: 'cypress:app', active: true })

      expect(telemetry.getSpan('cypress:app')).toBe(span)
      expect(singleton.getSpan).toHaveBeenCalledWith('cypress:app')

      expect(telemetry.findActiveSpan(findFn)).toBe(span)
      expect(singleton.findActiveSpan).toHaveBeenCalledWith(findFn)

      telemetry.endActiveSpanAndChildren(span)
      expect(singleton.endActiveSpanAndChildren).toHaveBeenCalledWith(span)

      expect(telemetry.getActiveContextObject()).toBe(context)
    })

    it('finds a singleton the app sets after this module loads', () => {
      expect(telemetry.getSpan('cypress:app')).toBeUndefined()

      const span = createSpan()
      const singleton = createSingleton()

      vi.mocked(singleton.getSpan).mockReturnValue(span)
      window.cypressTelemetrySingleton = singleton

      expect(telemetry.getSpan('cypress:app')).toBe(span)
    })
  })
})
