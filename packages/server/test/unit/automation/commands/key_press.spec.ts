import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import os from 'os'
import type { Mock } from 'vitest'
import type { SupportedKey, SupportedNamedKey } from '@packages/types'
import { NamedKeys, toSupportedKey, SpaceKey } from '@packages/types'
import type { SendDebuggerCommand } from '../../../../lib/browsers/cdp-protocol/cdp_automation'
import { cdpKeyPress, bidiKeyPress, BidiOverrideCodepoints } from '../../../../lib/automation/commands/key_press'
import type { Client as WebdriverClient } from 'webdriver'
import type { Protocol } from 'devtools-protocol'

const stubbedClientMethods = ['inputPerformActions', 'inputReleaseActions', 'getActiveElement', 'findElement', 'scriptEvaluate', 'getWindowHandle', 'switchToWindow', 'browsingContextGetTree'] as const

type StubbedClient = WebdriverClient & Record<typeof stubbedClientMethods[number], Mock>

type MockedSendDebuggerCommand = SendDebuggerCommand & Mock

describe('key:press automation command', () => {
  const tab: SupportedKey = toSupportedKey('Tab')

  describe('cdp', () => {
    const activeElementExpression = `document.activeElement instanceof HTMLIFrameElement ? document.activeElement.name || document.activeElement.id : ''`
    let sendFn: MockedSendDebuggerCommand
    const topFrameId = 'abc'
    const autFrameId = 'def'

    // @ts-expect-error - partial mock of the execution context
    const topExecutionContext: Protocol.Runtime.ExecutionContextDescription = {
      id: 123,
      auxData: {
        frameId: topFrameId,
      },
    }
    // @ts-expect-error - partial mock of the execution context
    const autExecutionContext: Protocol.Runtime.ExecutionContextDescription = {
      id: 456,
      auxData: {
        frameId: autFrameId,
      },
    }

    let executionContexts: Map<Protocol.Runtime.ExecutionContextId, Protocol.Runtime.ExecutionContextDescription> = new Map()

    const autFrame = {
      frame: {
        id: autFrameId,
        name: 'Your project:',
      },
    }

    const frameTree: Protocol.Page.FrameTree = {
      // @ts-expect-error - partial mock of the frame tree
      frame: {
        id: topFrameId,
      },
      childFrames: [
        // @ts-expect-error - partial mock of the frame tree
        autFrame,
      ],
    }

    // per-context answers to the active element evaluation; any other command,
    // or a context with no entry here, resolves undefined
    let activeElementResponses: Map<Protocol.Runtime.ExecutionContextId, () => Protocol.Runtime.EvaluateResponse>

    beforeEach(() => {
      activeElementResponses = new Map()
      sendFn = vi.fn(async (command: string, data: any) => {
        if (command === 'Runtime.evaluate' && data?.expression === activeElementExpression) {
          return activeElementResponses.get(data.contextId)?.()
        }

        return undefined
      }) as unknown as MockedSendDebuggerCommand

      executionContexts.set(topExecutionContext.id, topExecutionContext)
      executionContexts.set(autExecutionContext.id, autExecutionContext)
    })

    afterEach(() => {
      vi.restoreAllMocks()
    })

    describe('when the aut frame does not have focus', () => {
      const topActiveElement: Protocol.Runtime.EvaluateResponse = {
        result: {
          type: 'string',
          value: '',
        },
      }

      beforeEach(() => {
        activeElementResponses.set(topExecutionContext.id, () => topActiveElement)
      })

      it('focuses the frame and sends keydown and keyup', async () => {
        await cdpKeyPress(tab, sendFn, executionContexts, frameTree)
        expect(sendFn).toHaveBeenCalledWith('Runtime.evaluate', {
          expression: 'window.focus()',
          contextId: autExecutionContext.id,
        })

        const tabParams = { code: 'Tab', key: 'Tab', windowsVirtualKeyCode: 9, nativeVirtualKeyCode: 9 }

        expect(sendFn).toHaveBeenCalledWith('Input.dispatchKeyEvent', { type: 'rawKeyDown', ...tabParams })
        expect(sendFn).toHaveBeenCalledWith('Input.dispatchKeyEvent', { type: 'keyUp', ...tabParams })
      })

      describe('when there are invalid execution contexts associated with the top frame', () => {
        // @ts-expect-error - this is a "fake" partial
        const invalidExecutionContext: Protocol.Runtime.ExecutionContextDescription = {
          id: 9,
          auxData: {
            frameId: topFrameId,
          },
        }

        beforeEach(() => {
          executionContexts = new Map()
          executionContexts.set(invalidExecutionContext.id, invalidExecutionContext)
          executionContexts.set(topExecutionContext.id, topExecutionContext)
          executionContexts.set(autExecutionContext.id, autExecutionContext)
          activeElementResponses.set(invalidExecutionContext.id, () => {
            throw new Error('Cannot find context with specified id')
          })
        })

        it('does not throw', async () => {
          let thrown: any = undefined

          try {
            await cdpKeyPress(tab, sendFn, executionContexts, frameTree)
          } catch (e) {
            thrown = e
          }

          expect(thrown).toBeUndefined()
        })
      })
    })

    describe('when the aut frame has focus', () => {
      const topActiveElement: Protocol.Runtime.EvaluateResponse = {
        result: {
          type: 'string',
          value: autFrame.frame.name,
        },
      }

      beforeEach(() => {
        activeElementResponses.set(topExecutionContext.id, () => topActiveElement)
      })

      describe('when supplied a valid named key', () => {
        // Virtual key codes from the US layout that Puppeteer and Playwright use
        const virtualKeyCodes: Record<SupportedNamedKey, number> = {
          Backspace: 8,
          Tab: 9,
          Enter: 13,
          Escape: 27,
          Space: 32,
          PageUp: 33,
          PageDown: 34,
          End: 35,
          Home: 36,
          ArrowLeft: 37,
          ArrowUp: 38,
          ArrowRight: 39,
          ArrowDown: 40,
          Insert: 45,
          Delete: 46,
        }

        const keysWithoutText = NamedKeys.filter((k) => k !== SpaceKey && k !== 'Enter')

        for (const key of keysWithoutText) {
          it(`dispatches a raw keydown and a keyup with the ${key} virtual key code and no text`, async () => {
            await cdpKeyPress(toSupportedKey(key), sendFn, executionContexts, frameTree)

            const expectedParams = {
              key,
              code: key,
              windowsVirtualKeyCode: virtualKeyCodes[key],
              nativeVirtualKeyCode: virtualKeyCodes[key],
            }

            expect(sendFn).toHaveBeenCalledWith('Input.dispatchKeyEvent', { type: 'rawKeyDown', ...expectedParams })
            expect(sendFn).toHaveBeenCalledWith('Input.dispatchKeyEvent', { type: 'keyUp', ...expectedParams })
          })
        }

        it(`dispatches '\\r' as text with the Enter key, so Chromium fires keypress and submits forms`, async () => {
          await cdpKeyPress(toSupportedKey('Enter'), sendFn, executionContexts, frameTree)

          const expectedParams = {
            key: 'Enter',
            code: 'Enter',
            windowsVirtualKeyCode: 13,
            nativeVirtualKeyCode: 13,
            text: '\r',
            unmodifiedText: '\r',
          }

          expect(sendFn).toHaveBeenCalledWith('Input.dispatchKeyEvent', { type: 'keyDown', ...expectedParams })
          expect(sendFn).toHaveBeenCalledWith('Input.dispatchKeyEvent', { type: 'keyUp', ...expectedParams })
        })

        it(`dispatches ' ' as key and text, with the Space code, when the named Space key is pressed`, async () => {
          await cdpKeyPress(toSupportedKey(SpaceKey), sendFn, executionContexts, frameTree)

          const expectedParams = {
            key: ' ',
            code: 'Space',
            windowsVirtualKeyCode: 32,
            nativeVirtualKeyCode: 32,
            text: ' ',
            unmodifiedText: ' ',
          }

          expect(sendFn).toHaveBeenCalledWith('Input.dispatchKeyEvent', { type: 'keyDown', ...expectedParams })
          expect(sendFn).toHaveBeenCalledWith('Input.dispatchKeyEvent', { type: 'keyUp', ...expectedParams })
        })

        it('sends no editing commands outside macOS', async () => {
          vi.spyOn(os, 'platform').mockReturnValue('linux')

          for (const key of NamedKeys) {
            await cdpKeyPress(toSupportedKey(key), sendFn, executionContexts, frameTree)
          }

          const dispatched = sendFn.mock.calls.filter(([command]) => command === 'Input.dispatchKeyEvent')

          expect(dispatched).toHaveLength(NamedKeys.length * 2)
          dispatched.forEach(([, params]) => expect(params).not.toHaveProperty('commands'))
        })

        describe('on macOS', () => {
          beforeEach(() => {
            vi.spyOn(os, 'platform').mockReturnValue('darwin')
          })

          const macCommands: [SupportedNamedKey, string][] = [
            ['Backspace', 'deleteBackward'],
            ['Delete', 'deleteForward'],
            ['Escape', 'cancelOperation'],
            ['ArrowUp', 'moveUp'],
            ['ArrowDown', 'moveDown'],
            ['ArrowLeft', 'moveLeft'],
            ['ArrowRight', 'moveRight'],
            ['Home', 'scrollToBeginningOfDocument'],
            ['End', 'scrollToEndOfDocument'],
            ['PageUp', 'scrollPageUp'],
            ['PageDown', 'scrollPageDown'],
          ]

          for (const [key, command] of macCommands) {
            it(`sends the ${command} editing command with the ${key} keydown only`, async () => {
              await cdpKeyPress(toSupportedKey(key), sendFn, executionContexts, frameTree)

              expect(sendFn).toHaveBeenCalledWith('Input.dispatchKeyEvent', expect.objectContaining({ type: 'rawKeyDown', key, commands: [command] }))

              const keyUp = sendFn.mock.calls.find(([command, params]) => command === 'Input.dispatchKeyEvent' && params.type === 'keyUp')

              expect(keyUp?.[1]).toMatchObject({ key })
              expect(keyUp?.[1]).not.toHaveProperty('commands')
            })
          }

          for (const key of ['Tab', 'Enter', SpaceKey, 'Insert'] as const) {
            it(`sends no editing command with ${key}`, async () => {
              await cdpKeyPress(toSupportedKey(key), sendFn, executionContexts, frameTree)

              sendFn.mock.calls
              .filter(([command]) => command === 'Input.dispatchKeyEvent')
              .forEach(([, params]) => expect(params).not.toHaveProperty('commands'))
            })
          }
        })
      })

      describe('when supplied a valid character key', () => {
        const key: SupportedKey = 'a' as SupportedKey

        it('adds text to the keydown event data', async () => {
          await cdpKeyPress(key, sendFn, executionContexts, frameTree)

          expect(sendFn).toHaveBeenCalledWith('Input.dispatchKeyEvent', {
            type: 'keyDown',
            key,
            text: key,
          })
        })
      })

      describe('when supplied a utf8 key', () => {
        const codeOne = 'e'
        const codeTwo = '́'
        const value = 'é'
        let key: SupportedKey

        beforeEach(() => {
          key = toSupportedKey(value)
        })

        it('dispatches a keydown followed by a keyup event to the provided send fn with the a keycode', async () => {
          await cdpKeyPress(key, sendFn, executionContexts, frameTree)

          expect(sendFn).toHaveBeenCalledWith('Input.dispatchKeyEvent', {
            type: 'keyDown',
            key: codeOne,
            text: codeOne,
          })

          expect(sendFn).toHaveBeenCalledWith('Input.dispatchKeyEvent', {
            type: 'keyUp',
            key: codeOne,
            text: codeOne,
          })

          expect(sendFn).toHaveBeenCalledWith('Input.dispatchKeyEvent', {
            type: 'keyDown',
            key: codeTwo,
            text: codeTwo,
          })

          expect(sendFn).toHaveBeenCalledWith('Input.dispatchKeyEvent', {
            type: 'keyUp',
            key: codeTwo,
            text: codeTwo,
          })
        })
      })
    })
  })

  describe('bidi', () => {
    let client: StubbedClient
    let autContext: string
    let key: SupportedKey
    const iframeElement = {
      'element-6066-11e4-a52e-4f735466cecf': 'uuid-1',
    }
    const otherElement = {
      'element-6066-11e4-a52e-4f735466cecf': 'uuid-2',
    }
    const topLevelContext = 'b7173d71-c76c-41ec-beff-25a72f7cae13'

    beforeEach(() => {
      client = stubbedClientMethods.reduce((acc, method) => {
        acc[method] = vi.fn()

        return acc
      }, {} as StubbedClient)

      autContext = 'someContextId'

      key = toSupportedKey('Tab')

      client.switchToWindow.mockResolvedValue(undefined)
      client.inputPerformActions.mockResolvedValue(undefined)
      client.browsingContextGetTree.mockResolvedValue({
        contexts: [
          {
            context: topLevelContext,
            children: [],
            url: 'someUrl',
            userContext: 'userContext',
            clientWindow: 'clientWindow',
            originalOpener: 'originalOpener',
          },
        ],
      })
    })

    describe('when the aut iframe is not in focus', () => {
      beforeEach(() => {
        client.getWindowHandle.mockResolvedValue(topLevelContext)
        client.findElement.mockImplementation((using: string, value: string) => using === 'css selector' && value === 'iframe.aut-iframe' ? iframeElement : undefined)
        client.getActiveElement.mockResolvedValue(otherElement)
      })

      it('focuses the frame before dispatching keydown and keyup, and then releases the input actions', async () => {
        await bidiKeyPress(key, client, autContext, 'idSuffix')
        expect(client.scriptEvaluate).toHaveBeenCalledWith({
          expression: 'window.focus()',
          target: { context: autContext },
          awaitPromise: false,
        })

        const expectedValue = BidiOverrideCodepoints[key] ?? key

        expect(client.inputPerformActions.mock.calls[0][0]).toStrictEqual({
          context: autContext,
          actions: [{
            type: 'key',
            id: 'someContextId-Tab-idSuffix',
            actions: [
              { type: 'keyDown', value: expectedValue },
              { type: 'keyUp', value: expectedValue },
            ],
          }],
        })

        expect(client.inputReleaseActions).toHaveBeenCalledWith({
          context: autContext,
        })
      })
    })

    describe('when webdriver classic has no active window', () => {
      beforeEach(() => {
        client.getWindowHandle.mockRejectedValue(new Error())
      })

      it('activates the top level context window', async () => {
        await bidiKeyPress(key, client, autContext, 'idSuffix')
        expect(client.switchToWindow).toHaveBeenCalledWith(topLevelContext)
      })
    })

    describe('when webdriver classic has the top level context as the active window', () => {
      beforeEach(() => {
        client.getWindowHandle.mockResolvedValue(topLevelContext)
      })

      it('does not activate the top level context window', async () => {
        await bidiKeyPress(key, client, autContext, 'idSuffix')
        expect(client.switchToWindow).not.toHaveBeenCalled()
      })
    })

    describe('when webdriver classic has a different window than the top level context as the active window', () => {
      beforeEach(() => {
        client.getWindowHandle.mockResolvedValue('fa54442b-bc42-45fa-9996-88b7fd066211')
      })

      it('activates the top level context window', async () => {
        await bidiKeyPress(key, client, autContext, 'idSuffix')
        expect(client.switchToWindow).toHaveBeenCalledWith(topLevelContext)
      })
    })

    describe('when supplied an overridden codepoint', () => {
      beforeEach(() => {
        client.findElement.mockImplementation((using: string, value: string) => using === 'css selector' && value === 'iframe.aut-iframe' ? iframeElement : undefined)
        client.getActiveElement.mockResolvedValue(iframeElement)
      })

      for (const [key, value] of Object.entries(BidiOverrideCodepoints) as [SupportedKey, string][]) {
        // special handling to render the source unicode instead of the rendered unicode
        it(`dispatches a keydown and keyup action with the value '\\u${value.charCodeAt(0).toString(16).toUpperCase()}' for key '${key}'`, async () => {
          await bidiKeyPress(key, client, autContext, 'idSuffix')

          expect(client.inputPerformActions.mock.calls[0][0]).toStrictEqual({
            context: autContext,
            actions: [{
              type: 'key',
              id: `someContextId-${key}-idSuffix`,
              actions: [
                { type: 'keyDown', value },
                { type: 'keyUp', value }, // in some browsers, F6 will cause the frame to lose focus, so the keyup will not be triggered
              ],
            }],
          })

          expect(client.inputReleaseActions).toHaveBeenCalledWith({
            context: autContext,
          })
        })
      }
    })

    describe('when supplied a multi-codepointutf8 key', () => {
      const codeOne = 'e'
      const codeTwo = '́'
      const value = 'é'
      let key: SupportedKey

      beforeEach(() => {
        key = toSupportedKey(value)
      })

      it('dispatches one keydown followed by a keyup event for each codepoint', async () => {
        await bidiKeyPress(key, client, autContext, 'idSuffix')

        expect(client.inputPerformActions.mock.calls[0][0]).toStrictEqual({
          context: autContext,
          actions: [{
            type: 'key',
            id: `someContextId-${key}-idSuffix`,
            actions: [
              { type: 'keyDown', value: codeOne },
              { type: 'keyUp', value: codeOne },
              { type: 'keyDown', value: codeTwo },
              { type: 'keyUp', value: codeTwo },
            ],
          }],
        })
      })
    })
  })
})
