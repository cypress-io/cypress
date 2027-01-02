// Exposed to users as `Cypress.Blob`. Each export keeps the name, arguments and
// sync or async shape documented at https://on.cypress.io/blob, which users'
// specs depend on.

// String.fromCharCode takes its arguments on the stack, so a large buffer
// spread in one call throws a RangeError.
const CHUNK_SIZE = 0x8000

const loadImage = (src: string, crossOrigin?: string): Promise<HTMLImageElement> => {
  return new Promise((resolve, reject) => {
    const img = new Image()

    if (crossOrigin) {
      img.crossOrigin = crossOrigin
    }

    img.onload = () => resolve(img)
    img.onerror = reject
    img.src = src
  })
}

const imgToCanvas = (img: HTMLImageElement): HTMLCanvasElement => {
  const canvas = document.createElement('canvas')

  canvas.width = img.width
  canvas.height = img.height
  canvas.getContext('2d')?.drawImage(img, 0, 0, img.width, img.height)

  return canvas
}

export function createBlob (parts?: BlobPart[] | null, properties: BlobPropertyBag | string = {}): Blob {
  return new Blob(parts ?? [], typeof properties === 'string' ? { type: properties } : properties)
}

export function createObjectURL (blob: Blob): string {
  return URL.createObjectURL(blob)
}

export function revokeObjectURL (url: string): void {
  URL.revokeObjectURL(url)
}

export function arrayBufferToBinaryString (buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer)
  let binary = ''

  for (let i = 0; i < bytes.length; i += CHUNK_SIZE) {
    binary += String.fromCharCode(...bytes.subarray(i, i + CHUNK_SIZE))
  }

  return binary
}

export function binaryStringToArrayBuffer (binary: string): ArrayBuffer {
  const bytes = new Uint8Array(binary.length)

  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i)
  }

  return bytes.buffer
}

export function arrayBufferToBlob (buffer: ArrayBuffer, type?: string): Blob {
  return createBlob([buffer], type)
}

export function blobToArrayBuffer (blob: Blob): Promise<ArrayBuffer> {
  return blob.arrayBuffer()
}

export async function blobToBinaryString (blob: Blob): Promise<string> {
  return arrayBufferToBinaryString(await blob.arrayBuffer())
}

export function base64StringToBlob (base64: string, type?: string): Blob {
  const parts = [binaryStringToArrayBuffer(atob(base64))]

  return type ? createBlob(parts, { type }) : createBlob(parts)
}

export function binaryStringToBlob (binary: string, type?: string): Blob {
  // Round-trips through btoa so a character above U+00FF throws instead of
  // being silently truncated to a byte.
  return base64StringToBlob(btoa(binary), type)
}

export async function blobToBase64String (blob: Blob): Promise<string> {
  return btoa(await blobToBinaryString(blob))
}

// `data:image/png;base64,iVBORw0KG...` becomes a Blob of type `image/png`.
// Synchronous, unlike `fetch(dataURL)`, because the documented API returns a
// Blob rather than a Promise.
export function dataURLToBlob (dataURL: string): Blob {
  const comma = dataURL.indexOf(',')
  const header = dataURL.slice(0, comma)
  const type = header.slice('data:'.length).split(';')[0]

  if (comma === -1 || !header.startsWith('data:') || !type) {
    throw new TypeError(`Cypress.Blob.dataURLToBlob() expected a data URL with a content type, received: ${dataURL.slice(0, 50)}`)
  }

  return createBlob([binaryStringToArrayBuffer(atob(dataURL.slice(comma + 1)))], { type })
}

export async function blobToDataURL (blob: Blob): Promise<string> {
  return `data:${blob.type};base64,${await blobToBase64String(blob)}`
}

// Resolves with null, as canvas.toBlob does, when the canvas has no pixels.
export function canvasToBlob (canvas: HTMLCanvasElement, type?: string, quality?: number): Promise<Blob | null> {
  return new Promise((resolve) => canvas.toBlob(resolve, type, quality))
}

export async function imgSrcToDataURL (src: string, type = 'image/png', crossOrigin?: string, quality?: number): Promise<string> {
  return imgToCanvas(await loadImage(src, crossOrigin)).toDataURL(type, quality)
}

export async function imgSrcToBlob (src: string, type = 'image/png', crossOrigin?: string, quality?: number): Promise<Blob | null> {
  return canvasToBlob(imgToCanvas(await loadImage(src, crossOrigin)), type, quality)
}
