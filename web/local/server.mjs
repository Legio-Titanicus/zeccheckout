import { createServer } from "node:http";
import { mkdirSync } from "node:fs";
import next from "next";
import { localApi } from "./api.mjs";

const hostname = "127.0.0.1",
  port = Number(process.env.PORT || 3344);
const app = next({ dev: true, hostname, port, conf: { devIndicators: false } });
await app.prepare();
const nextHandler = app.getRequestHandler();
mkdirSync(".local", { recursive: true, mode: 0o700 });
const api = localApi(".local/accounts.sqlite");
const server = createServer(async (req, res) => {
  try {
    if (req.headers.host !== hostname + ":" + port) {
      res.writeHead(403);
      res.end();
      return;
    }
    if (req.url.startsWith("/api/v1/")) await api.handle(req, res);
    else await nextHandler(req, res);
  } catch {
    if (!res.headersSent) res.writeHead(500);
    res.end();
  }
});
server.listen(port, hostname, () =>
  console.log("Local workspace at http://" + hostname + ":" + port),
);
server.on("close", api.close);
