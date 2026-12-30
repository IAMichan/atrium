/** What the core calls the Cloud among the computers of the account (sync.CloudName). It never shows. */
const CLOUD = ['Atrium', 'in the cloud'].join(' ')

export const isCloudName = (name: string | undefined): boolean => name === CLOUD

/** The name of a computer or the Cloud by itself, such as in a list. */
export const placeTitle = (name: string): string => (isCloudName(name) ? 'Cloud' : name)

/** The same in the middle of a sentence. */
export const placeInText = (name: string): string => (isCloudName(name) ? 'the Cloud' : name)

/** A text of the core that can have that name in it, such as why an account is off. */
export const withPlaces = (text: string): string => text.replace(`“${CLOUD}”`, '“Cloud”')
