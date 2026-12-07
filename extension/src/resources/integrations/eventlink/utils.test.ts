import { describe, it, expect, vi, beforeEach } from "vitest"
import { getAuthToken, getClientHeader, isJwtExpired } from "~/resources/integrations/eventlink/utils"
import { sendToContentScript } from "@plasmohq/messaging"

vi.mock("@plasmohq/messaging", () => ({
  sendToContentScript: vi.fn()
}))

vi.mock("bowser", () => ({
  default: {
    parse: vi.fn(() => ({
      os: { name: "Windows" },
      browser: { name: "Chrome", version: "123.4.5" }
    }))
  }
}))

describe("getClientHeader", () => {
  beforeEach(() => {
    global.fetch = vi.fn()
  })

  it("returns a header with random version if fetch fails", async () => {
    vi.mocked(sendToContentScript).mockRejectedValueOnce("fail")

    const header = await getClientHeader()
    expect(header).toMatch(/^client:eventlink version:[a-f0-9]{8} platform:Windows\/chrome\/123\.4\.5$/)
  })

  it("returns a header using version extracted from remote script", async () => {
    vi.mocked(sendToContentScript).mockResolvedValueOnce("https://some-script.js")
    global.fetch = vi.fn(() =>
      Promise.resolve({
        text: () => Promise.resolve(`var SGW_VERSION: "1.2.3"`),
      } as any)
    )

    const header = await getClientHeader()
    expect(header).toMatch("version:1.2.3")
    expect(header).toMatch("Windows/chrome/123.4.5")
  })

  it("falls back to the current EventLink config when app settings is a placeholder", async () => {
    vi.mocked(sendToContentScript).mockResolvedValueOnce("https://eventlink.wizards.com/assets/appsettings.js")
    global.fetch = vi.fn((url) => Promise.resolve({
      text: () => Promise.resolve(
        url === "https://eventlink.wizards.com/config.js"
          ? 'window.__APP_CONFIG__ = { SGW_VERSION: "6ea86725" }'
          : 'const config = { SGW_VERSION: "$SGW_VERSION" }'
      )
    } as any))

    const header = await getClientHeader()
    expect(header).toMatch("version:6ea86725")
  })
})

describe("getAuthToken", () => {
  beforeEach(() => {
    vi.restoreAllMocks()
  })

  it("returns accessToken from the current EventLink cookie", async () => {
    const token = { accessToken: "abc123", expiresAt: "2099-01-01T00:00:00.000Z" }
    const encoded = encodeURIComponent(JSON.stringify(token))

    vi.stubGlobal("chrome", {
      cookies: {
        get: (opts, cb) => cb(opts.name === "_client_EL" ? { value: encoded } : undefined)
      }
    })

    const result = await getAuthToken()
    expect(result).toBe("abc123")
  })

  it("keeps reading the legacy clientAuth cookie", async () => {
    const token = { access_token: "legacy-token" }
    const encoded = btoa(JSON.stringify(token))

    vi.stubGlobal("chrome", {
      cookies: {
        get: (opts, cb) => cb(opts.name === "clientAuth" ? { value: encoded } : undefined)
      }
    })

    const result = await getAuthToken()
    expect(result).toBe("legacy-token")
  })

  it("returns null if no cookie is found", async () => {
    vi.stubGlobal("chrome", {
      cookies: {
        get: (_opts, cb) => cb(undefined)
      }
    })

    const result = await getAuthToken()
    expect(result).toBeNull()
  })
})

describe("isJwtExpired", () => {
  it("accepts base64url encoded JWT payloads", () => {
    const payload = btoa(JSON.stringify({ exp: Math.floor(Date.now() / 1000) + 3600 }))
      .replace(/\+/g, "-")
      .replace(/\//g, "_")
      .replace(/=+$/, "")

    expect(isJwtExpired(`header.${payload}.signature`)).toBe(false)
  })
})
