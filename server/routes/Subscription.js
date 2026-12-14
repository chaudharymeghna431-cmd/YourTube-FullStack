import express from "express";

import {
  activateSubscription,
  getSubscriptionDetails,
  cancelSubscription,

} from "../controllers/Subscription.js";

import verifyFirebaseToken from "../middleware/verifyFirebaseToken.js";

const routes = express.Router();

routes.use(verifyFirebaseToken);

routes.get("/details", getSubscriptionDetails);
routes.post("/activate", activateSubscription);
routes.post("/cancel", cancelSubscription);
export default routes;