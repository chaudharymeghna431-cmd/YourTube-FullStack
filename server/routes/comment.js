import express from "express";
import {
  deletecomment,
  editcomment,
  getallcomment,
  getReportedComments,
  moderateComment,
  postcomment,
  replyToComment,
  reportComment,
  translateComment,
  voteOnComment,
} from "../controllers/comment.js";
import verifyFirebaseToken from "../middleware/verifyFirebaseToken.js";

const routes = express.Router();

routes.use(verifyFirebaseToken);

routes.get("/admin/reports", getReportedComments);
routes.patch("/admin/:id/moderation", moderateComment);
routes.post("/postcomment", postcomment);
routes.delete("/deletecomment/:id", deletecomment);
routes.post("/editcomment/:id", editcomment);
routes.post("/:id/replies", replyToComment);
routes.post("/:id/vote", voteOnComment);
routes.post("/:id/report", reportComment);
routes.post("/:id/translate", translateComment);
routes.get("/:videoid", getallcomment);

export default routes;
