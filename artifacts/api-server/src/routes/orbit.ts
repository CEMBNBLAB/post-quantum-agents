import { Router, type IRouter } from "express";
import { OrbitIndex } from "../lib/orbit";
import { ORBIT_SNAPSHOT } from "../lib/orbit-snapshot";
import { createOrbitStore } from "../lib/orbit-store";

export const orbitStore = createOrbitStore(ORBIT_SNAPSHOT, () => new OrbitIndex(undefined, ORBIT_SNAPSHOT));

const router: IRouter = Router();

// Public, read-only. Every visitor immediately gets the persisted snapshot.
// Blockchain reads and persistence happen only in the background.
router.get("/orbit/transactions", (req, res) => {
  orbitStore.ensureStarted();
  const { body, etag } = orbitStore.read();
  res.setHeader("Cache-Control", "public, max-age=30, stale-while-revalidate=300");
  res.setHeader("ETag", etag);
  if (req.headers["if-none-match"] === etag || req.headers["if-none-match"] === "W/" + etag) {
    res.status(304).end();
    return;
  }
  res.type("application/json").send(body);
});

export default router;
