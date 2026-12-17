export const name = 'echo'

export const words = Array.from({ length: 2500 }, (_, i) => `echo-${String(i).padStart(4, '0')}`)
