import express from "express";
import { streamVideo } from "../controllers/Stream.js";
import verifyFirebaseToken from "../middleware/verifyFirebaseToken.js";

const routes = express.Router();

routes.get(
  "/:videoId",
  verifyFirebaseToken,
  streamVideo
);

export default routes;