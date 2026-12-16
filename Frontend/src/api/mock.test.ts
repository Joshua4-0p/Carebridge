import { beforeEach, describe, expect, it, vi } from "vitest"
import { mockRequest } from "./mock"
import type { Consultation } from "./types"

beforeEach(() => {
  const store = new Map<string, string>()
  vi.stubGlobal("navigator", { onLine: true })
  vi.stubGlobal("localStorage", {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => void store.set(k, v),
    removeItem: (k: string) => void store.delete(k),
  })
})

describe("mock POST /consultations", () => {
  it("returns the same consultation when the phone retries with the same client id", async () => {
    const body = { complaint: "fever", client_consultation_id: "01JFZLOCAL" }
    const first = await mockRequest<Consultation>("POST", "/consultations", body, "u1|Patient")
    const retry = await mockRequest<Consultation>("POST", "/consultations", body, "u1|Patient")
    expect(retry.consultation_id).toBe(first.consultation_id)
    const list = await mockRequest<{ count: number }>("GET", "/consultations", undefined, "u1|Patient")
    expect(list.count).toBe(1)
  })
})
