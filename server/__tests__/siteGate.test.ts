/** The lock on a shared link: password, wrong-guess limit, daily chat cap. */
import { describe, it, expect, afterEach } from "vitest";
import express from "express";
import type { AddressInfo } from "net";
import { siteGate } from "../middleware/siteGate";

let close: (() => void) | undefined;
afterEach(() => close?.());

async function site(options: { password: string; chatsPerDay?: number }) {
  const app = express();
  app.use(siteGate(options));
  app.use((_req, res) => { res.send("in"); });
  const server = app.listen(0);
  close = () => server.close();
  await new Promise((r) => server.once("listening", r));
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return (path: string, password?: string, method = "GET", cookie?: string) =>
    fetch(url + path, { method, redirect: "manual", headers: cookie ? { Cookie: cookie } : password === undefined ? {} : { Authorization: `Basic ${Buffer.from(`vesta:${password}`).toString("base64")}` } });
}

const fetchRaw = (get: Awaited<ReturnType<typeof site>>, path: string) => get(path);

describe("siteGate", () => {
  it("asks for the password on pages, files and the API alike", async () => {
    const get = await site({ password: "right" });
    for (const path of ["/", "/api/chat", "/api/health", "/uploads/a.png"]) {
      const res = await get(path);
      expect(res.status).toBe(401);
      expect(res.headers.get("www-authenticate")).toMatch(/^Basic/);
    }
  });
  it("lets the right password in and keeps wrong or malformed ones out", async () => {
    const get = await site({ password: "right" });
    expect((await get("/", "right")).status).toBe(200);
    expect((await get("/", "wrong")).status).toBe(401);
    expect((await get("/", "")).status).toBe(401);
  });
  it("stops guessing after 20 wrong passwords", async () => {
    const get = await site({ password: "right" });
    for (let i = 0; i < 20; i++) await get("/", `guess${i}`);
    expect((await get("/", "guess")).status).toBe(429);
  });
  it("caps chat messages per day for the whole site, and nothing else", async () => {
    const get = await site({ password: "right", chatsPerDay: 2 });
    expect((await get("/api/chat", "right", "POST")).status).toBe(200);
    expect((await get("/api/chat/", "right", "POST")).status).toBe(200);
    const third = await get("/API/chat", "right", "POST");
    expect(third.status).toBe(429);
    expect((await third.json()).message).toMatch(/today/);
    expect((await get("/", "right")).status).toBe(200);
  });
 it("a link with the key signs the visitor in once and drops the key from the address", async () => {
    const get = await site({ password: "right" });
    const url = (await fetchRaw(get, "/profile?key=right"));
    expect(url.status).toBe(302);
    expect(url.headers.get("location")).toBe("/profile");
    const cookie = url.headers.get("set-cookie")!;
    expect(cookie).toMatch(/HttpOnly/);
    expect(cookie).not.toContain("right");
    expect((await get("/", undefined, "GET", cookie.split(";")[0])).status).toBe(200);
    expect((await get("/", undefined, "GET", "vesta_gate=forged")).status).toBe(401);
    expect((await get("/?key=wrong")).status).toBe(401);
    expect((await fetchRaw(get, "//evil.com?key=right")).headers.get("location")).toBe("/evil.com");
  });
  it("refuses to be built without a password", () => {
    expect(() => siteGate({ password: "" })).toThrow();
  });
});
