import { createHash, timingSafeEqual } from "node:crypto";
import type { NextFunction, Request, Response } from "express";

const loopback = new Set(["127.0.0.1", "::1", "localhost"]);
const localHosts = new Set(["127.0.0.1", "[::1]", "localhost"]);
const digest = (value: string) => createHash("sha256").update(value).digest();

export function accessPolicy(env: NodeJS.ProcessEnv) {
  const host = env.HOST || "127.0.0.1";
  const local = loopback.has(host);
  const user = env.LIFEOS_ACCESS_USER;
  const password = env.LIFEOS_ACCESS_PASSWORD;
  if ((!local || user !== undefined || password !== undefined) &&
      (!user?.trim() || user.includes(":") || !password?.trim())) {
    throw new Error("请同时配置 LIFEOS_ACCESS_USER 和 LIFEOS_ACCESS_PASSWORD，用户名不能包含冒号");
  }
  const expected = user && password ? digest(`${user}:${password}`) : undefined;

  function authorize(req: Request, res: Response, next: NextFunction) {
    if (req.method === "GET" && req.path === "/healthz") {
      res.status(200).type("text").send("ok");
      return;
    }

    const requestHost = req.get("host") ?? "";
    const hostname = requestHost.toLowerCase().replace(/:\d+$/, "");
    const fetchSite = req.get("sec-fetch-site");
    const origin = req.get("origin");
    if ((!expected && !localHosts.has(hostname)) ||
        (fetchSite !== "same-origin" && origin && ![`http://${requestHost}`, `https://${requestHost}`].includes(origin))) {
      res.status(403).json({ message: "当前请求来源不可访问 LifeOS" });
      return;
    }

    if (expected) {
      const basic = /^Basic ([A-Za-z0-9+/]+={0,2})$/i.exec(req.get("authorization") ?? "");
      if (!basic || !timingSafeEqual(expected, digest(Buffer.from(basic[1]!, "base64").toString("utf8")))) {
        res.setHeader("WWW-Authenticate", 'Basic realm="LifeOS", charset="UTF-8"');
        res.setHeader("Cache-Control", "no-store");
        res.status(401).json({ message: "请登录 LifeOS" });
        return;
      }
    }
    next();
  }

  return { host, authorize };
}
