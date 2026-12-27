import fs from "fs";
import path from "path";
import mongoose from "mongoose";

import video from "../Modals/video.js";
import { getOrCreateActiveSubscription } from "../services/subscriptionLifecycle.js";

const UPLOAD_DIR = path.resolve(process.cwd(), "uploads");

const planRanks = {
  Free: 0,
  Bronze: 1,
  Silver: 2,
  Gold: 3,
};

export const streamVideo = async (req, res) => {
  try {
    if (!req.user?._id) {
      return res.status(401).json({
        success: false,
        message: "Authentication required",
      });
    }

    const { videoId } = req.params;
    const userId = req.user._id;

    if (!mongoose.Types.ObjectId.isValid(videoId)) {
      return res.status(400).json({
        message: "Invalid video ID",
      });
    }

    const selectedVideo = await video.findById(videoId);

    if (!selectedVideo) {
      return res.status(404).json({
        message: "Video not found",
      });
    }

    const subscription = await getOrCreateActiveSubscription(userId);

    const currentPlan = subscription.plan;
    const requiredPlan = selectedVideo.requiredPlan || "Free";

    if (
  planRanks[currentPlan] === undefined ||
  planRanks[requiredPlan] === undefined ||
  planRanks[currentPlan] < planRanks[requiredPlan]
) {
  return res.status(403).json({
    success: false,
    message: `This video requires ${requiredPlan} subscription or higher.`,
    requiredPlan,
    currentPlan,
  });
}
    // Validate video path
    const filePath = path.resolve(
      process.cwd(),
      selectedVideo.filepath
    );

    const relativePath = path.relative(UPLOAD_DIR, filePath);

    if (
      !relativePath ||
      relativePath.startsWith("..") ||
      path.isAbsolute(relativePath)
    ) {
      return res.status(403).json({
        message: "Invalid video path",
      });
    }

    if (!fs.existsSync(filePath)) {
      return res.status(404).json({
        message: "Video file not found",
      });
    }

    const stat = fs.statSync(filePath);

    if (!stat.isFile()) {
      return res.status(400).json({
        message: "Invalid video file",
      });
    }

    const fileSize = stat.size;
    const range = req.headers.range;

    res.setHeader("Content-Type", "video/mp4");
    res.setHeader("Accept-Ranges", "bytes");
    res.setHeader("Cache-Control", "private, no-store");

    if (range) {
      const parts = range.replace(/bytes=/, "").split("-");

      const start = Number(parts[0]);
      const end = parts[1]
        ? Number(parts[1])
        : fileSize - 1;

      if (
        !Number.isInteger(start) ||
        !Number.isInteger(end) ||
        start < 0 ||
        start >= fileSize ||
        end < start ||
        end >= fileSize
      ) {
        return res.status(416).end();
      }

      res.status(206);

      res.setHeader(
        "Content-Range",
        `bytes ${start}-${end}/${fileSize}`
      );

      res.setHeader(
        "Content-Length",
        end - start + 1
      );

      fs.createReadStream(filePath, {
        start,
        end,
      }).pipe(res);
    } else {
      res.setHeader("Content-Length", fileSize);

      fs.createReadStream(filePath).pipe(res);
    }
  } catch (error) {
    console.error("Video streaming error:", error);

    if (!res.headersSent) {
      return res.status(500).json({
        message: "Unable to stream video",
      });
    }

    res.destroy(error);
  }
};