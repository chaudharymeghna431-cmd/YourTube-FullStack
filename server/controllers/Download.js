import mongoose from "mongoose";
import fs from "fs";
import path from "path";

import Download from "../Modals/Download.js";
import Subscription, {
  PLAN_LIMITS,
} from "../Modals/Subscription.js";
import video from "../Modals/video.js";

// Upload directory
const UPLOAD_DIR = path.resolve(process.cwd(), "uploads");

// Validate that file belongs to uploads directory
const isPathInsideUploads = (filePath) => {
  const resolvedPath = path.resolve(filePath);
  const relativePath = path.relative(UPLOAD_DIR, resolvedPath);

  return (
    relativePath !== "" &&
    relativePath !== ".." &&
    !relativePath.startsWith(`..${path.sep}`) &&
    !path.isAbsolute(relativePath)
  );
};

// UTC date keys for daily and monthly quota
const getDateKeys = () => {
  const now = new Date();

  return {
    today: now.toISOString().slice(0, 10),
    month: now.toISOString().slice(0, 7),
  };
};

// Get active subscription or safely create Free subscription
const getActiveSubscription = async (userId) => {
  let subscription = await Subscription.findOne({
    userId,
    status: "active",
  }).sort({ createdAt: -1 });

  // Check subscription expiry
  if (
    subscription &&
    subscription.expiryDate &&
    subscription.expiryDate <= new Date()
  ) {
    subscription.status = "expired";
    await subscription.save();

    subscription = null;
  }

  // Create Free subscription if no active subscription exists
  if (!subscription) {
    try {
      subscription = await Subscription.create({
        userId,
        plan: "Free",
        status: "active",
        startDate: new Date(),
        expiryDate: null,
        dailyDownloadLimit: PLAN_LIMITS.Free.daily,
        monthlyDownloadLimit: PLAN_LIMITS.Free.monthly,
        dailyDownloadsUsed: 0,
        monthlyDownloadsUsed: 0,
        dailyUsageDate: "",
        monthlyUsageMonth: "",
      });
    } catch (error) {
      // Handle simultaneous subscription creation
      if (error.code === 11000) {
        subscription = await Subscription.findOne({
          userId,
          status: "active",
        }).sort({ createdAt: -1 });

        if (!subscription) {
          throw error;
        }
      } else {
        throw error;
      }
    }
  }

  return subscription;
};

// Atomically reserve daily and monthly quota
const reserveQuota = async (subscriptionId, limits) => {
  const { today, month } = getDateKeys();
  const now = new Date();

  const subscription = await Subscription.findOneAndUpdate(
    {
      _id: subscriptionId,
      status: "active",

      $or: [
        { expiryDate: null },
        { expiryDate: { $gt: now } },
      ],

      $expr: {
        $and: [
          {
            $lt: [
              {
                $cond: [
                  { $eq: ["$dailyUsageDate", today] },
                  { $ifNull: ["$dailyDownloadsUsed", 0] },
                  0,
                ],
              },
              limits.daily,
            ],
          },

          {
            $lt: [
              {
                $cond: [
                  { $eq: ["$monthlyUsageMonth", month] },
                  { $ifNull: ["$monthlyDownloadsUsed", 0] },
                  0,
                ],
              },
              limits.monthly,
            ],
          },
        ],
      },
    },

    [
      {
        $set: {
          dailyDownloadsUsed: {
            $cond: [
              { $eq: ["$dailyUsageDate", today] },
              {
                $add: [
                  { $ifNull: ["$dailyDownloadsUsed", 0] },
                  1,
                ],
              },
              1,
            ],
          },

          monthlyDownloadsUsed: {
            $cond: [
              { $eq: ["$monthlyUsageMonth", month] },
              {
                $add: [
                  { $ifNull: ["$monthlyDownloadsUsed", 0] },
                  1,
                ],
              },
              1,
            ],
          },

          dailyUsageDate: today,
          monthlyUsageMonth: month,
          dailyDownloadLimit: limits.daily,
          monthlyDownloadLimit: limits.monthly,
        },
      },
    ],

    { new: true }
  );

  if (!subscription) {
    return {
      success: false,
      message: "Download quota exhausted or subscription expired",
    };
  }

  return {
    success: true,
    today,
    month,
  };
};

// Release quota after a failed download
const releaseQuota = async (
  subscriptionId,
  today,
  month
) => {
  await Subscription.updateOne(
    { _id: subscriptionId },

    [
      {
        $set: {
          dailyDownloadsUsed: {
            $cond: [
              {
                $and: [
                  { $eq: ["$dailyUsageDate", today] },
                  {
                    $gt: [
                      { $ifNull: ["$dailyDownloadsUsed", 0] },
                      0,
                    ],
                  },
                ],
              },

              {
                $subtract: [
                  { $ifNull: ["$dailyDownloadsUsed", 0] },
                  1,
                ],
              },

              { $ifNull: ["$dailyDownloadsUsed", 0] },
            ],
          },

          monthlyDownloadsUsed: {
            $cond: [
              {
                $and: [
                  { $eq: ["$monthlyUsageMonth", month] },
                  {
                    $gt: [
                      { $ifNull: ["$monthlyDownloadsUsed", 0] },
                      0,
                    ],
                  },
                ],
              },

              {
                $subtract: [
                  { $ifNull: ["$monthlyDownloadsUsed", 0] },
                  1,
                ],
              },

              { $ifNull: ["$monthlyDownloadsUsed", 0] },
            ],
          },
        },
      },
    ]
  );
};

// Collect device and browser information
const getRequestInformation = (req) => {
  const ipAddress =
    req.headers["x-forwarded-for"]?.split(",")[0]?.trim() ||
    req.socket.remoteAddress ||
    "";

  const userAgent = req.headers["user-agent"] || "";

  let deviceInfo = "Desktop";

  if (/iPad|Tablet/i.test(userAgent)) {
    deviceInfo = "Tablet";
  } else if (/Mobile|Android|iPhone/i.test(userAgent)) {
    deviceInfo = "Mobile";
  }

  let browser = "Unknown";

  if (userAgent.includes("Edg")) {
    browser = "Microsoft Edge";
  } else if (userAgent.includes("OPR")) {
    browser = "Opera";
  } else if (userAgent.includes("Firefox")) {
    browser = "Mozilla Firefox";
  } else if (userAgent.includes("Chrome")) {
    browser = "Google Chrome";
  } else if (userAgent.includes("Safari")) {
    browser = "Safari";
  }

  return {
    ipAddress,
    deviceInfo,
    browser,
  };
};

// Get download history
export const getDownloadHistory = async (req, res) => {
  try {
    const userId = req.user._id;

    const downloads = await Download.find({ userId })
      .populate("videoId")
      .sort({ downloadDate: -1 });

    return res.status(200).json({
      success: true,
      total: downloads.length,
      downloads,
    });
  } catch (error) {
    console.error("Download history error:", error);

    return res.status(500).json({
      success: false,
      message: "Unable to fetch download history",
    });
  }
};

// Download video
export const downloadVideo = async (req, res) => {
  let downloadRecord;
  let quotaReserved = false;
  let subscriptionId;
  let quotaDate;
  let quotaMonth;

  try {
    const { videoId } = req.params;
    const userId = req.user._id;

    // Validate video ID
    if (!mongoose.Types.ObjectId.isValid(videoId)) {
      return res.status(400).json({
        success: false,
        message: "Invalid video ID",
      });
    }

    // Find video
    const selectedVideo = await video.findById(videoId);

    if (!selectedVideo) {
      return res.status(404).json({
        success: false,
        message: "Video not found",
      });
    }

    // Validate video file information
    if (!selectedVideo.filepath || !selectedVideo.filename) {
      return res.status(404).json({
        success: false,
        message: "Video file information is missing",
      });
    }

    // Resolve and validate file path
    const filePath = path.resolve(selectedVideo.filepath);

    if (!isPathInsideUploads(filePath)) {
      return res.status(403).json({
        success: false,
        message: "Access to this file is not allowed",
      });
    }

    // Check file availability
    if (!fs.existsSync(filePath)) {
      return res.status(404).json({
        success: false,
        message: "Video file is not available",
      });
    }

    const fileStats = fs.statSync(filePath);

    if (!fileStats.isFile()) {
      return res.status(400).json({
        success: false,
        message: "Invalid video file",
      });
    }

    // Get active subscription
    const subscription = await getActiveSubscription(userId);

    const plan = subscription.plan;
    const limits = PLAN_LIMITS[plan];
// Subscription-based premium video access control
const planRanks = {
  Free: 0,
  Bronze: 1,
  Silver: 2,
  Gold: 3,
};

const requiredPlan = selectedVideo.requiredPlan || "Free";

if (planRanks[requiredPlan] === undefined) {
  return res.status(400).json({
    success: false,
    message: "Invalid video access plan",
  });
}

// Check subscription-based video access
if (
  planRanks[plan] === undefined ||
  planRanks[requiredPlan] === undefined ||
  planRanks[plan] < planRanks[requiredPlan]
) {
  return res.status(403).json({
    success: false,
    message: `This video requires ${requiredPlan} subscription or higher.`,
    requiredPlan,
    currentPlan: plan,
  });
}
    if (!limits) {
      return res.status(400).json({
        success: false,
        message: "Invalid subscription plan",
      });
    }

    subscriptionId = subscription._id;

    const { today, month } = getDateKeys();

    quotaDate = today;
    quotaMonth = month;

    const downloadKey = `${videoId}-${today}`;

    // Check existing download
    const existingDownload = await Download.findOne({
      userId,
      downloadKey,
    });

    // Block pending and completed duplicate requests
    if (
      existingDownload &&
      existingDownload.status !== "failed"
    ) {
      return res.status(409).json({
        success: false,
        message: "You have already requested this video today",
        status: existingDownload.status,
      });
    }

    // Reserve quota before starting download or retry
    const reservation = await reserveQuota(
      subscriptionId,
      limits
    );

    if (!reservation.success) {
      return res.status(403).json({
        success: false,
        message: reservation.message,
      });
    }

    quotaReserved = true;

    // Collect request information
    const {
      ipAddress,
      deviceInfo,
      browser,
    } = getRequestInformation(req);

    // Retry failed download or create a new record
    if (existingDownload) {
      downloadRecord = await Download.findOneAndUpdate(
        {
          _id: existingDownload._id,
          userId,
          status: "failed",
        },

        {
          $set: {
            downloadDate: new Date(),
            completedAt: null,
            status: "pending",
            fileName: selectedVideo.filename,
            fileSize: fileStats.size,
            subscriptionPlan: plan,
            ipAddress,
            deviceInfo,
            browser,
            errorMessage: "",
          },
        },

        { new: true }
      );

      // Another retry may already be running
      if (!downloadRecord) {
        throw new Error(
          "This download is already being processed"
        );
      }
    } else {
      downloadRecord = await Download.create({
        userId,
        videoId,
        downloadDate: new Date(),
        status: "pending",
        fileName: selectedVideo.filename,
        fileSize: fileStats.size,
        subscriptionPlan: plan,
        ipAddress,
        deviceInfo,
        browser,
        downloadKey,
      });
    }

    // Send video file
    return res.download(
      filePath,
      selectedVideo.filename,

      async (error) => {
        try {
          if (error) {
            const updateResult = await Download.updateOne(
              {
                _id: downloadRecord._id,
                status: "pending",
              },

              {
                $set: {
                  status: "failed",
                  errorMessage: error.message,
                },
              }
            );

            // Release quota only once
            if (updateResult.modifiedCount === 1) {
              await releaseQuota(
                subscriptionId,
                quotaDate,
                quotaMonth
              );
            }

            console.error(
              "Download failed:",
              error.message
            );

            if (!res.headersSent) {
              return res.status(500).json({
                success: false,
                message: "Download failed",
              });
            }

            return;
          }

          // Mark download completed
          await Download.updateOne(
            {
              _id: downloadRecord._id,
              status: "pending",
            },

            {
              $set: {
                status: "completed",
                completedAt: new Date(),
                errorMessage: "",
              },
            }
          );
        } catch (updateError) {
          console.error(
            "Download record update error:",
            updateError
          );
        }
      }
    );
  } catch (error) {
    console.error("Download controller error:", error);

    // Mark failed and release reserved quota
    if (quotaReserved) {
      if (downloadRecord) {
        const updateResult = await Download.updateOne(
          {
            _id: downloadRecord._id,
            status: "pending",
          },

          {
            $set: {
              status: "failed",
              errorMessage: error.message,
            },
          }
        ).catch(() => ({ modifiedCount: 0 }));

        if (updateResult.modifiedCount === 1) {
          await releaseQuota(
            subscriptionId,
            quotaDate,
            quotaMonth
          ).catch(console.error);
        }
      } else {
        await releaseQuota(
          subscriptionId,
          quotaDate,
          quotaMonth
        ).catch(console.error);
      }
    }

    if (error.code === 11000) {
      return res.status(409).json({
        success: false,
        message: "Duplicate download request",
      });
    }

    if (!res.headersSent) {
      return res.status(500).json({
        success: false,
        message:
          error.message ||
          "Download could not be completed",
      });
    }
  }
};
