import express, { type Express } from "express";
import cors from "cors";
import cookieParser from "cookie-parser";
import pinoHttp from "pino-http";
import router from "./routes";
import { logger } from "./lib/logger";
import { SECURITY_HEADERS, createLimiter, isAllowedOrigin } from "./lib/security";

const app: Express = express();

app.disable("x-powered-by");
// Several private-network proxies sit in front of this server. Skipping them leaves the visitor's own
// address in req.ip; anything a visitor adds to X-Forwarded-For lies further left and is ignored.
app.set("trust proxy", ["loopback", "linklocal", "uniquelocal"]);
app.use((_req, res, next) => {
  res.set(SECURITY_HEADERS);
  next();
});

app.use(
  pinoHttp({
    logger,
    serializers: {
      req(req) {
        return {
          id: req.id,
          method: req.method,
          url: req.url?.split("?")[0],
        };
      },
      res(res) {
        return {
          statusCode: res.statusCode,
        };
      },
    },
  }),
);
app.use(cors({ origin: (origin, done) => done(null, !!origin && isAllowedOrigin(origin)), credentials: true }));

// Circle pages poll every few seconds, so reading is generous and writing is not.
const reads = createLimiter(600, 60_000);
const writes = createLimiter(60, 60_000);
app.use("/api", (req, res, next) => {
  // The developer API has its own limits, per API key and per address.
  if (req.path.startsWith("/v1/")) return next();
  // The Fast Lane RPC proxy has its own per-address limit (180/min).
  if (req.path === "/fastlane/rpc") return next();
  const limit = req.method === "GET" || req.method === "HEAD" || req.method === "OPTIONS" ? reads : writes;
  const wait = limit(req.ip ?? "unknown");
  if (!wait) return next();
  res.set("Retry-After", String(wait)).status(429).json({ error: "rate_limited" });
});
app.use(express.json({ limit: "32kb" }));
app.use(cookieParser());
app.use(express.urlencoded({ extended: true }));

app.use("/api", router);

export default app;
