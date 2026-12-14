
import express from "express";
import {
  getallvideo,
  uploadvideo,
} from "../controllers/video.js";
import upload from "../filehelper/filehelper.js";
import verifyFirebaseToken from "../middleware/verifyFirebaseToken.js";

const routes = express.Router();

// Only authenticated users can upload videos
routes.post(
  "/upload",
  verifyFirebaseToken,
  upload.single("file"),
  uploadvideo
);

// Public video listing
routes.get("/getall", getallvideo);

export default routes;
