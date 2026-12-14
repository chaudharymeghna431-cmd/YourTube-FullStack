import express from "express";
import {
  getDownloadHistory,
  downloadVideo,
} from "../controllers/Download.js";

import verifyFirebaseToken from "../middleware/verifyFirebaseToken.js";

const routes = express.Router();

routes.use(verifyFirebaseToken);

routes.get("/history", getDownloadHistory);
routes.get("/:videoId", downloadVideo);

export default routes;