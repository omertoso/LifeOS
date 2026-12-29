import "reflect-metadata";
import { existsSync } from "node:fs";
import { join, resolve } from "node:path";
import { NestFactory } from "@nestjs/core";
import type { NestExpressApplication } from "@nestjs/platform-express";
import type { NextFunction, Request, Response } from "express";
import { AppModule } from "./app.module";
import { compression } from "./common/compression";
import { accessPolicy } from "./common/access";

async function bootstrap() {
  const { host, authorize } = accessPolicy(process.env);
  const app = await NestFactory.create<NestExpressApplication>(AppModule);
  app.setGlobalPrefix("api");
  app.use(authorize);
  // 备份里包含文章正文，允许导回超过默认 100 KB 的 JSON 文件。
  app.useBodyParser("json", { limit: "32mb" });
  // 响应压缩：brotli 优先，文本类响应才压，失败回退原始响应
  app.use(compression());

  serveWeb(app);

  const port = Number(process.env.PORT ?? 8100);
  await app.listen(port, host);
  // eslint-disable-next-line no-console
  console.log(`[lifeos-api] http://localhost:${port}/api`);
}

/**
 * 生产模式（pnpm start）：API 直接托管前端构建产物（apps/web/dist）——
 * 单进程、单端口，首屏下载的是压缩混淆、按路由拆分后的代码（dev 模式下
 * vite 要下发未压缩的全量组件库，体积是它的近十倍）。
 *
 * 仅当 LIFEOS_SERVE_WEB=1 时启用（api 的 start 脚本会设置）。开发模式不会
 * 把过期的构建产物挂出去，前端照常走 5174 + 代理。
 */
function serveWeb(app: NestExpressApplication): void {
  if (process.env.LIFEOS_SERVE_WEB !== "1") return;
  const dist = process.env.LIFEOS_WEB_DIST
    ? resolve(process.env.LIFEOS_WEB_DIST)
    : resolve(__dirname, "..", "..", "web", "dist");
  const indexHtml = join(dist, "index.html");
  if (!existsSync(indexHtml)) {
    // eslint-disable-next-line no-console
    console.log("[lifeos-api] 未找到前端构建产物（apps/web/dist），本次仅提供 API");
    return;
  }

  app.useStaticAssets(dist, {
    index: false,
    setHeaders: (res, filePath) => {
      // assets/ 下的文件名带内容哈希，可长期缓存；index.html 等必须每次重新校验
      if (filePath.startsWith(join(dist, "assets"))) {
        res.setHeader("Cache-Control", "public, max-age=31536000, immutable");
      } else {
        res.setHeader("Cache-Control", "no-cache");
      }
    },
  });

  // SPA 回退：前端路由（/goals、/projects/3 …）一律回 index.html。
  // /api 交还给 Nest 路由（包括它自己的 404）；带扩展名的是静态文件，没找到就让它是 404。
  app.use((req: Request, res: Response, next: NextFunction) => {
    if (req.method !== "GET" || req.path === "/api" || req.path.startsWith("/api/") || req.path.includes(".")) {
      next();
      return;
    }
    res.setHeader("Cache-Control", "no-cache");
    res.sendFile(indexHtml);
  });

  // eslint-disable-next-line no-console
  console.log(`[lifeos-api] 已托管前端构建产物：${dist}`);
}

void bootstrap();
