import { Router, type IRouter } from "express";
import healthRouter from "./health";
import hubRouter from "./hub";
import muaRouter from "./mua";

const router: IRouter = Router();

router.use(healthRouter);
router.use(hubRouter);
router.use(muaRouter);

export default router;
