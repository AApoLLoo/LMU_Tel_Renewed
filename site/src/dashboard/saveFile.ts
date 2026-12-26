import type { DashboardValue } from './context'

/** Keeps a file where the driver finds it, and says where: in the app, the downloads of this PC; in a browser, its own. */
export async function saveFile(keep: DashboardValue['keepFile'], name: string, data: Blob): Promise<string> {
  if (keep) return `« ${await keep(name, data)} » est dans Téléchargements.`
  const url = URL.createObjectURL(data)
  const a = Object.assign(document.createElement('a'), { href: url, download: name })
  a.click()
  // Once the browser has taken it.
  setTimeout(() => URL.revokeObjectURL(url), 10_000)
  return `« ${name} » se télécharge.`
}
