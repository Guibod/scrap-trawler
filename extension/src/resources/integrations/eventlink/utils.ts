import { sendToContentScript } from "@plasmohq/messaging"
import Bowser from "bowser"

const EVENTLINK_URL = "https://eventlink.wizards.com"
const AUTH_COOKIE_NAMES = ["_client_EL", "clientAuth"] as const

function defaultRandomVersion() {
  return [...Array(8)]
    .map(() => Math.floor(Math.random() * 16).toString(16))
    .join("")
}

export async function getClientHeader() {
  let sgwVersion: string | null = null
  const fullUrl = await sendToContentScript({ name: "contents/app-settings", body: null})
    .catch(e => {
      return null
    })

  if (fullUrl) {
    try {
      const scriptContent = await fetch(fullUrl).then(response => response.text());
      sgwVersion = extractSgwVersion(scriptContent)
    } catch (error) {
      // silence this, we’ll use the random version
    }
  }

  if (!sgwVersion) {
    try {
      const config = await fetch(`${EVENTLINK_URL}/config.js`).then(response => response.text())
      sgwVersion = extractSgwVersion(config)
    } catch (error) {
      // Silence this; the random version below may still work.
    }
  }

  sgwVersion ??= defaultRandomVersion()

  const parsed = Bowser.parse(navigator.userAgent);
  const platform = parsed.os.name || "unknown";
  const browser = (parsed.browser.name || "unknown").toLowerCase();
  const version = parsed.browser.version || "unknown";
  return `client:eventlink version:${sgwVersion} platform:${platform}/${browser}/${version}`
}

function extractSgwVersion(scriptContent: string): string | null {
  const match = scriptContent.match(/SGW_VERSION\s*:\s*"(?<version>[^"]+)"/)
  const version = match?.groups?.version
  return version && !version.startsWith("$") ? version : null
}

export async function getAuthToken(): Promise<string | null> {
  for (const name of AUTH_COOKIE_NAMES) {
    const cookie = await new Promise<chrome.cookies.Cookie | null>((resolve) => {
      chrome.cookies.get({ url: EVENTLINK_URL, name }, resolve)
    })

    if (!cookie?.value) continue

    const token = parseAuthCookie(cookie.value)
    if (token) return token
  }

  return null
}

function parseAuthCookie(value: string): string | null {
  const candidates = [value]

  try {
    const decoded = decodeURIComponent(value)
    if (decoded !== value) candidates.push(decoded)
  } catch {
    // Keep the original value as a possible legacy cookie representation.
  }

  for (const candidate of candidates) {
    const payload = parseJson(candidate) ?? parseBase64Json(candidate)
    const token = payload?.accessToken ?? payload?.access_token
    if (typeof token === "string" && token.length > 0) return token
  }

  return null
}

function parseJson(value: string): Record<string, unknown> | null {
  try {
    const parsed: unknown = JSON.parse(value)
    return parsed !== null && typeof parsed === "object"
      ? parsed as Record<string, unknown>
      : null
  } catch {
    return null
  }
}

function parseBase64Json(value: string): Record<string, unknown> | null {
  try {
    const normalized = value.replace(/-/g, "+").replace(/_/g, "/")
    const padded = normalized + "=".repeat((4 - normalized.length % 4) % 4)
    return parseJson(atob(padded))
  } catch {
    return null
  }
}

export function isJwtExpired(token: string): boolean {
  try {
    const [, payloadBase64] = token.split(".")
    if (!payloadBase64) return true

    const normalized = payloadBase64.replace(/-/g, "+").replace(/_/g, "/")
    const padded = normalized + "=".repeat((4 - normalized.length % 4) % 4)
    const payloadJson = atob(padded)
    const payload = JSON.parse(payloadJson)

    if (typeof payload.exp !== "number") return true // no exp = assume invalid

    const now = Math.floor(Date.now() / 1000)
    return payload.exp < now
  } catch {
    return true // malformed = treat as expired
  }
}
