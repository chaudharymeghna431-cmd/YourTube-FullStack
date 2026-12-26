
import express from "express";

import {
  getPlaybackProgress,
  getallhistoryVideo,
  handlehistory,
  handleview,
  removeHistory,
  savePlaybackProgress,
} from "../controllers/history.js";
import verifyFirebaseToken from "../middleware/verifyFirebaseToken.js";

const routes = express.Router();

routes.get(
  "/:videoId/progress",
  verifyFirebaseToken,
  getPlaybackProgress
);
routes.put(
  "/:videoId/progress",
  verifyFirebaseToken,
  savePlaybackProgress
);
routes.get("/:userId", getallhistoryVideo);
routes.post("/views/:videoId", handleview);
routes.post("/:videoId", handlehistory);
routes.delete("/remove/:historyId", removeHistory);

export default routes;
