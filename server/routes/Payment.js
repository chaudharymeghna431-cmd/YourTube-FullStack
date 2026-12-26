import express from "express";

import {
  createPaymentOrder,
  verifyPayment,
  updateCheckoutStatus,
  getPaymentHistory,
  downloadInvoice,
} from "../controllers/Payment.js";

import verifyFirebaseToken from "../middleware/verifyFirebaseToken.js";

const routes = express.Router();

routes.use(verifyFirebaseToken);

routes.post("/create-order", createPaymentOrder);
routes.post("/verify", verifyPayment);
routes.post("/checkout-status", updateCheckoutStatus);
routes.get("/history", getPaymentHistory);
routes.get("/invoice/:paymentId", downloadInvoice);
export default routes;