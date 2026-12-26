import express from "express";
import { updateprofile } from "../controllers/auth.js";
import {
  getSecurityOverview,
  login,
  logout,
  resendLoginOtp,
  revokeOtherSessions,
  revokeTrustedDevice,
  verifyLoginOtp,
} from "../controllers/security.js";
import verifyFirebaseToken from "../middleware/verifyFirebaseToken.js";
const routes = express.Router();

routes.post("/login", login);
routes.post("/otp/verify", verifyLoginOtp);
routes.post("/otp/resend", resendLoginOtp);
routes.post("/logout", verifyFirebaseToken, logout);
routes.get("/security", verifyFirebaseToken, getSecurityOverview);
routes.post(
  "/security/sessions/revoke-others",
  verifyFirebaseToken,
  revokeOtherSessions
);
routes.delete(
  "/security/devices/:deviceId",
  verifyFirebaseToken,
  revokeTrustedDevice
);
routes.patch("/update", verifyFirebaseToken, updateprofile);
routes.patch("/update/:id", verifyFirebaseToken, updateprofile);
export default routes;
