import type { Protocol } from 'devtools-protocol'
import type { SupportedKey, SupportedNamedKey } from '@packages/types'
import { NamedKeys, toSupportedKey, isSupportedKey, USKeyboard, AUT_FRAME_NAME_IDENTIFIER } from '@packages/types'
import type { SendDebuggerCommand } from '../../browsers/cdp-protocol/cdp_automation'
import type { Client } from 'webdriver'
import Debug from 'debug'
import os from 'os'
import { isEqual, omit } from 'lodash'
import { evaluateInFrameContext } from '../helpers/evaluate_in_frame_context'

const debug = Debug('cypress:server:automation:command:keypress')

// This type is not exported from webdriver, but we need it to type the .map call in the bidi implementation
type InputKeySourceAction = Parameters<Client['inputPerformActions']>[0]['actions'][number] extends infer ActionParams
  ? ActionParams extends { type: 'key', actions: infer Actions }
    ? Actions extends Array<infer Action> ? Action : never
    : never
  : never

type CdpKeyParams = Pick<Protocol.Input.DispatchKeyEventRequest, 'key' | 'code' | 'text' | 'unmodifiedText' | 'windowsVirtualKeyCode' | 'nativeVirtualKeyCode' | 'commands'>

// On macOS, Chromium takes editing actions from the Cocoa commands the OS
// would bind to the key, which a synthetic CDP event has to name itself.
// These are the commands macOS binds to each unmodified key.
const MacEditingCommands: Partial<Record<SupportedNamedKey, string>> = {
  'Backspace': 'deleteBackward',
  'Delete': 'deleteForward',
  'Escape': 'cancelOperation',
  'ArrowUp': 'moveUp',
  'ArrowDown': 'moveDown',
  'ArrowLeft': 'moveLeft',
  'ArrowRight': 'moveRight',
  'Home': 'scrollToBeginningOfDocument',
  'End': 'scrollToEndOfDocument',
  'PageUp': 'scrollPageUp',
  'PageDown': 'scrollPageDown',
}

function isNamedKey (key: SupportedKey): key is SupportedKey & SupportedNamedKey {
  return NamedKeys.includes(key)
}

function getKeyParams (key: SupportedKey): CdpKeyParams {
  if (!isSupportedKey(key)) {
    throw new Error(`Invalid key: ${key}`)
  }

  if (!isNamedKey(key)) {
    return {
      key,
      text: key,
    }
  }

  // Chromium decides a key's default action (deleting text, moving the caret,
  // submitting a form, scrolling) from its virtual key code, not from `key`.
  // Enter needs its '\r' text too: without text Chromium fires no keypress,
  // so Enter neither activates a button nor submits a form.
  const namedKey: SupportedNamedKey = key
  const description: { key: string, code: string, keyCode: number, text?: string } = USKeyboard[namedKey]
  // as in Puppeteer, a key whose value is one character (Space's ' ') types it
  const text = description.text ?? (description.key.length === 1 ? description.key : undefined)
  const macCommand = os.platform() === 'darwin' ? MacEditingCommands[namedKey] : undefined

  return {
    key: description.key,
    code: description.code,
    windowsVirtualKeyCode: description.keyCode,
    nativeVirtualKeyCode: description.keyCode,
    ...(text ? { text, unmodifiedText: text } : {}),
    ...(macCommand ? { commands: [macCommand] } : {}),
  }
}

export async function cdpKeyPress (
  inKey: SupportedKey,
  send: SendDebuggerCommand,
  contexts: Map<Protocol.Runtime.ExecutionContextId, Protocol.Runtime.ExecutionContextDescription>,
  frameTree: Protocol.Page.FrameTree,
): Promise<void> {
  const key = toSupportedKey(inKey)

  debug('cdp keypress', { key, length: [...key].length })
  const autFrame = frameTree.childFrames?.find(({ frame }) => {
    return frame.name?.includes(AUT_FRAME_NAME_IDENTIFIER)
  })

  if (!autFrame) {
    throw new Error('Could not find AUT frame')
  }

  const topActiveElement = await evaluateInFrameContext(
    `document.activeElement instanceof HTMLIFrameElement ? document.activeElement.name || document.activeElement.id : ''`,
    send, contexts, frameTree.frame,
  )

  const autFrameIsActive = typeof topActiveElement.result.value === 'string' && !!autFrame.frame.name && topActiveElement.result.value.includes(autFrame.frame.name)

  if (!autFrameIsActive) {
    await evaluateInFrameContext('window.focus()', send, contexts, autFrame.frame)
  }

  try {
    // Named keys must be dispatched as full strings,
    // single-character keys must be dispatched as single characters,
    // multi-codepoint characters must be dispatched as individual codepoints
    const chars = NamedKeys.includes(key) ? [key] : [...key]

    for (const char of chars) {
      const params = getKeyParams(toSupportedKey(char))

      debug('dispatching keydown', params)

      await send('Input.dispatchKeyEvent', {
        // a keydown without text must be raw, or Chromium treats it as a
        // keypress that produced no character
        type: params.text ? 'keyDown' : 'rawKeyDown',
        ...params,
      })

      // a command on keyUp too would run the edit a second time
      const keyUpParams = omit(params, 'commands')

      debug('dispatching keyup', keyUpParams)
      await send('Input.dispatchKeyEvent', {
        type: 'keyUp',
        ...keyUpParams,
      })
    }
  } catch (e) {
    debug(e)
    throw e
  }
}

async function getActiveWindow (client: Client) {
  try {
    return await client.getWindowHandle()
  } catch (e) {
    return undefined
  }
}

// While other browsers support the named keys, BiDi does not.
// We need to override the codepoints for the named keys to work.
export const BidiOverrideCodepoints: Record<SupportedNamedKey, string> = {
  'ArrowDown': '\uE015',
  'ArrowLeft': '\uE012',
  'ArrowRight': '\uE014',
  'ArrowUp': '\uE013',
  'End': '\uE010',
  'Home': '\uE011',
  'PageDown': '\uE00F',
  'PageUp': '\uE00E',
  'Enter': '\uE007',
  'Tab': '\uE004',
  'Backspace': '\uE003',
  'Delete': '\uE017',
  'Insert': '\uE016',
  'Space': '\uE00D',
  'Escape': '\uE00C',
}

// any is fine to be used here because the key must be typeguarded before it can be used as a supported key
export async function bidiKeyPress (inKey: any, client: Client, autContext: string, idSuffix?: string): Promise<void> {
  const activeWindow = await getActiveWindow(client)
  const { contexts: [{ context: topLevelContext }] } = await client.browsingContextGetTree({})

  debug('bidi keypress', { inKey, activeWindow, topLevelContext })
  const key = toSupportedKey(BidiOverrideCodepoints[inKey] ?? inKey)

  // TODO: refactor for Cy15 https://github.com/cypress-io/cypress/issues/31480
  if (activeWindow !== topLevelContext) {
    debug('Primary window is not currently active; attempting to activate')
    try {
      await client.switchToWindow(topLevelContext)
    } catch (e) {
      debug('Error while attempting to activate main browser tab:', e)
      const err = new Error(`Unable to activate main browser tab: ${e?.message || 'Unknown Error Occurred'}. DEBUG namespace cypress:server:automation:command:keypress for more information.`)

      throw err
    }
  }

  try {
    const autFrameElement = await client.findElement('css selector', 'iframe.aut-iframe')
    const activeElement = await client.getActiveElement()

    if (!isEqual(autFrameElement, activeElement)) {
      debug('aut iframe is not currently focused; focusing aut iframe: ', autContext)
      await client.scriptEvaluate(
        {
          expression: `window.focus()`,
          target: { context: autContext },
          awaitPromise: false,
        },
      )
    }
  } catch (e) {
    debug('Error occurred during aut frame focus detection:', e)
    const err = new Error(`Unable to focus the AUT iframe: ${e?.message || 'Unknown Error Occurred'}. DEBUG namespace cypress:server:automation:command:keypress for more information.`)

    throw err
  }

  try {
    const chars = NamedKeys.includes(inKey) ? [key] : [...key]

    const actions = chars.map((value): InputKeySourceAction[] => {
      return [
        { type: 'keyDown', value },
        { type: 'keyUp', value },
      ]
    })
    .reduce((arr, el) => [...arr, ...el], [])

    debug('preparing to perform InputKeySourceActions:', { actions })

    await client.inputPerformActions({
      context: autContext,
      actions: [{
        type: 'key',
        id: `${autContext}-${inKey}-${idSuffix || Date.now()}`,
        actions,
      }],
    })

    await client.inputReleaseActions({
      context: autContext,
    })
  } catch (e) {
    debug(e)
    const err = new Error(`Unable to perform key press command for '${key}' key: ${e?.message || 'Unknown Error Occurred'}. DEBUG namespace cypress:server:automation:command:keypress for more information.`)

    throw err
  }
}
