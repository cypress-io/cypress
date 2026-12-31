// Cypress is a global module, so import/export isn't allowed there. This file
// defines the global BlobUtil namespace that cypress.d.ts reads the
// Cypress.Blob type from.

export = BlobUtil
export as namespace BlobUtil

declare namespace BlobUtil {
  interface BlobUtilStatic {
    /**
     * Creates a `Blob` from its parts. `properties` is usually `{ type: contentType }`, or just the content type as a string.
     * @example Cypress.Blob.createBlob(['hello world'], 'text/plain')
     */
    createBlob(parts?: BlobPart[] | null, properties?: BlobPropertyBag | string): Blob
    /** Creates an object URL for a `Blob`, like `URL.createObjectURL()`. */
    createObjectURL(blob: Blob): string
    /** Releases an object URL made by `createObjectURL()`, like `URL.revokeObjectURL()`. */
    revokeObjectURL(url: string): void
    /** Converts a `Blob` to a binary string, one character per byte. */
    blobToBinaryString(blob: Blob): Promise<string>
    /**
     * Converts a base64-encoded string to a `Blob`.
     * @example Cypress.Blob.base64StringToBlob(base64, 'image/png')
     */
    base64StringToBlob(base64: string, type?: string): Blob
    /** Converts a binary string, one character per byte, to a `Blob`. */
    binaryStringToBlob(binary: string, type?: string): Blob
    /** Converts a `Blob` to a base64-encoded string. */
    blobToBase64String(blob: Blob): Promise<string>
    /**
     * Converts a base64 data URL, such as `'data:image/png;base64,iVBORw0KG...'`, to a `Blob` of that content type.
     */
    dataURLToBlob(dataURL: string): Blob
    /** Converts a `Blob` to a base64 data URL, such as `'data:image/png;base64,iVBORw0KG...'`. */
    blobToDataURL(blob: Blob): Promise<string>
    /**
     * Loads an image and paints it to a canvas to get a data URL in `type` (default `'image/png'`). Only the first frame of an animated GIF is kept.
     * @param crossOrigin set to `'anonymous'` for a CORS-enabled image on another origin, to avoid a tainted canvas
     * @param quality a number between 0 and 1, for `'image/jpeg'` or `'image/webp'`
     */
    imgSrcToDataURL(src: string, type?: string, crossOrigin?: string, quality?: number): Promise<string>
    /**
     * Converts a canvas to a `Blob` in `type` (default `'image/png'`).
     * @param quality a number between 0 and 1, for `'image/jpeg'` or `'image/webp'`
     */
    canvasToBlob(canvas: HTMLCanvasElement, type?: string, quality?: number): Promise<Blob>
    /**
     * Loads an image and paints it to a canvas to get a `Blob` in `type` (default `'image/png'`). Only the first frame of an animated GIF is kept.
     * @param crossOrigin set to `'anonymous'` for a CORS-enabled image on another origin, to avoid a tainted canvas
     * @param quality a number between 0 and 1, for `'image/jpeg'` or `'image/webp'`
     */
    imgSrcToBlob(src: string, type?: string, crossOrigin?: string, quality?: number): Promise<Blob>
    /** Converts an `ArrayBuffer` to a `Blob`. */
    arrayBufferToBlob(buffer: ArrayBuffer, type?: string): Blob
    /** Converts a `Blob` to an `ArrayBuffer`. */
    blobToArrayBuffer(blob: Blob): Promise<ArrayBuffer>
    /** Converts an `ArrayBuffer` to a binary string, one character per byte. */
    arrayBufferToBinaryString(buffer: ArrayBuffer): string
    /** Converts a binary string, one character per byte, to an `ArrayBuffer`. */
    binaryStringToArrayBuffer(binary: string): ArrayBuffer
  }
}
