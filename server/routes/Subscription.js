import express from "express";

import {
  activateSubscription,
  getSubscriptionDetails,
  getSubscriptionHistory,
  cancelSubscription,
} from "../controllers/Subscription.js";

import verifyFirebaseToken from "../middleware/verifyFirebaseToken.js";

const routes = express.Router();

routes.use(verifyFirebaseToken);

routes.get("/details", getSubscriptionDetails);
routes.get("/history", getSubscriptionHistory);
routes.post("/activate", activateSubscription);
routes.post("/cancel", cancelSubscription);
export default routes;