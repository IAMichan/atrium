/** Room for the own keyboard (features/keyboard). A page treats it as it does the one of the phone. */
let height = 0
let follower: (() => void) | null = null

/** How much of the page the own keyboard covers, 0 while it is away. */
export const ownKeysHeight = (): number => height

export function coverWithKeys(px: number): void {
  if (px === height) return
  height = px
  const { dataset } = document.documentElement
  if (px) dataset.ownKeys = ''
  else delete dataset.ownKeys
  if (follower) return follower()
  const page = window.innerHeight
  if (height) makeRoom(page - height, height, height)
  else takeRoomBack()
}

/** In the browser web/viewport.ts makes the room, together with that for the phone's keyboard. */
export function followOwnKeys(follow: () => void): () => void {
  follower = follow
  return () => {
    follower = null
  }
}

/** Is this on the keys? Tapping them closes no menu and leaves no field. */
export const isOnKeys = (target: EventTarget | null): boolean =>
  !!(target as Element | null)?.closest?.('.own-keys')

/** `under` is the part of the page that goes on below the keyboard. */
export function makeRoom(visible: number, covered: number, under: number): void {
  const { style, dataset } = document.documentElement
  style.setProperty('--app-height', `${visible}px`)
  style.setProperty('--safe-bottom', '0px')
  style.setProperty('--keyboard-height', `${covered}px`)
  style.setProperty('--under-keyboard', `${under}px`)
  dataset.keyboard = ''
}

export function takeRoomBack(): void {
  const { style, dataset } = document.documentElement
  style.removeProperty('--app-height')
  style.removeProperty('--safe-bottom')
  style.removeProperty('--under-keyboard')
  delete dataset.keyboard
}
