import { td } from './i18n'

export function errorMessage(error: unknown, fallback = 'That did not work. Try again.'): string {
  if (!(error instanceof Error) || !error.message) return fallback
  // The client's own text for an answer without a message ("PUT /v1/x failed (500)") means nothing to a person.
  return / failed \(\d{3}\)$/.test(error.message) ? fallback : td(error.message)
}
