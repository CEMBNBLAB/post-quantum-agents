// GET /launchpad/quote-pairs: the static Quote Pair Registry. Public data; no database and no secrets.
import { Router, type IRouter } from "express";
import { mainnetQuoteConfig, quotePairs, type StockSymbol } from "@workspace/hub-protocol/quote-pairs";

export function createQuotePairsRouter(deployment: { address: string | null; quotes: Record<StockSymbol, string | null> }): IRouter {
  const router: IRouter = Router();
  const body = { chainId: 97, stockCurve: deployment.address, pairs: quotePairs(deployment.quotes), mainnet: mainnetQuoteConfig() };
  router.get("/launchpad/quote-pairs", (_req, res) => {
    res.set("Cache-Control", "public, max-age=60").json(body);
  });
  return router;
}
