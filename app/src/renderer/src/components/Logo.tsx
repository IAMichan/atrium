import logo from './atrium.svg'

/** The logo in its own colours, for the public page. In the app itself it is AppLogo. */
export function Logo({ size = 32 }: { size?: number }) {
  return <img src={logo} width={size} height={size} alt="" aria-hidden="true" />
}
