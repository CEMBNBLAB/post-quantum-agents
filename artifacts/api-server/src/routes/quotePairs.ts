import { createQuotePairsRouter } from "../lib/quotePairs";
import { STOCK_CURVE } from "../lib/stock-curve-deployment";

export default createQuotePairsRouter(STOCK_CURVE);
