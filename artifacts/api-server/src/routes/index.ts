import { Router, type IRouter } from "express";
import healthRouter from "./health";
import hubRouter from "./hub";
import muaRouter from "./mua";
import relayRouter from "./relay";
import registryRouter from "./registry";
import launchpadRouter from "./launchpad";
import walletRegistryRouter from "./walletRegistry";
import quotePairsRouter from "./quotePairs";
import burnsRouter from "./burns";
import developerV1Router from "./developerV1";
import fastlaneRouter from "./fastlane";
import fastlaneNymRouter from "./fastlane-nym";
import orbitRouter from "./orbit";

const router: IRouter = Router();

router.use(healthRouter);
router.use(hubRouter);
router.use(muaRouter);
router.use(relayRouter);
router.use(registryRouter);
router.use(launchpadRouter);
router.use(walletRegistryRouter);
router.use(quotePairsRouter);
router.use(burnsRouter);
router.use(developerV1Router);
router.use(fastlaneRouter);
router.use(fastlaneNymRouter);
router.use(orbitRouter);

export default router;
