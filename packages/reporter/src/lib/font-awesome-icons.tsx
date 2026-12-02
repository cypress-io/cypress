import React from 'react'

// Glyph paths from Font Awesome Free 6.0.0 by @fontawesome - https://fontawesome.com
// License - https://fontawesome.com/license/free (Icons: CC BY 4.0)
// Copyright 2022 Fonticons, Inc.
//
// Inline SVGs keep the look of the icon font these glyphs came from without
// shipping its stylesheet and font files. `.font-awesome-icon` in `base.scss`
// sizes and aligns them the way the font did.

type IconProps = React.SVGProps<SVGSVGElement>

const FontAwesomeIcon = ({ name, path, className, ...props }: IconProps & { name: string, path: string }) => (
  <svg
    aria-hidden='true'
    className={`font-awesome-icon font-awesome-icon-${name} ${className ?? ''}`.trim()}
    fill='currentColor'
    viewBox='0 0 512 512'
    xmlns='http://www.w3.org/2000/svg'
    {...props}
  >
    <path d={path} />
  </svg>
)

export const CircleSolidIcon = (props: IconProps) => (
  <FontAwesomeIcon {...props} name='circle-solid' path='M512 256C512 397.4 397.4 512 256 512C114.6 512 0 397.4 0 256C0 114.6 114.6 0 256 0C397.4 0 512 114.6 512 256z' />
)

export const CircleRegularIcon = (props: IconProps) => (
  <FontAwesomeIcon {...props} name='circle-regular' path='M512 256C512 397.4 397.4 512 256 512C114.6 512 0 397.4 0 256C0 114.6 114.6 0 256 0C397.4 0 512 114.6 512 256zM256 48C141.1 48 48 141.1 48 256C48 370.9 141.1 464 256 464C370.9 464 464 370.9 464 256C464 141.1 370.9 48 256 48z' />
)

export const BanIcon = (props: IconProps) => (
  <FontAwesomeIcon {...props} name='ban' path='M512 256C512 397.4 397.4 512 256 512C114.6 512 0 397.4 0 256C0 114.6 114.6 0 256 0C397.4 0 512 114.6 512 256zM99.5 144.8C77.15 176.1 64 214.5 64 256C64 362 149.1 448 256 448C297.5 448 335.9 434.9 367.2 412.5L99.5 144.8zM448 256C448 149.1 362 64 256 64C214.5 64 176.1 77.15 144.8 99.5L412.5 367.2C434.9 335.9 448 297.5 448 256V256z' />
)
