declare module '@cypress/debugging-proxy' {
  import type http from 'http'

  interface DebuggingProxyOptions {
    keepRequests?: boolean
    auth?: {
      username?: string
      password?: string
    }
    https?: {
      cert: string | Buffer
      key: string | Buffer
    }
    onConnect?: (domain: string, port: number) => boolean
    onRequest?: (url: string, req: http.IncomingMessage, res: http.ServerResponse) => void
  }

  class DebuggingProxy {
    constructor (options?: DebuggingProxyOptions)
    readonly options: DebuggingProxyOptions
    readonly server: http.Server
    readonly requests: http.IncomingMessage[]
    readonly correctAuth: string | undefined
    start (port: number): Promise<void>
    stop (): Promise<void>
  }

  export = DebuggingProxy
}
