import { Router, type IRouter } from "express";
import healthRouter from "./health";
import hubRouter from "./hub";
import muaRouter from "./mua";
import relayRouter from "./relay";
import registryRouter from "./registry";

const router: IRouter = Router();

router.use(healthRouter);
router.use(hubRouter);
router.use(muaRouter);
router.use(relayRouter);
router.use(registryRouter);

export default router;
