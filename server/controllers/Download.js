import mongoose from "mongoose";
import { randomUUID } from "crypto";
import fs from "fs";
import path from "path";

import Download from "../Modals/Download.js";
import Subscription, {
  PLAN_LIMITS,
} from "../Modals/Subscription.js";
import video from "../Modals/video.js";
import { getOrCreateActiveSubscription } from "../services/subscriptionLifecycle.js";

// Upload directory
const UPLOAD_DIR = path.resolve(process.cwd(), "uploads");
const RESERVATION_HEARTBEAT_INTERVAL_MS = 5 * 60 * 1000;
const RESERVATION_LEASE_MS =
  RESERVATION_HEARTBEAT_INTERVAL_MS * 3;
let staleReservationCleanupRunning = false;
let legacyReservationInspectionComplete = false;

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

// Atomically reserve daily and monthly quota
const reserveQuota = async (subscriptionId, limits) => {
  const { today, month } = getDateKeys();
  const now = new Date();
  const reservationId = randomUUID();

  const subscription = await Subscription.findOneAndUpdate(
    {
      _id: subscriptionId,
      status: "active",
      quotaReservations: { $ne: reservationId },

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
          quotaReservations: {
            $concatArrays: [
              { $ifNull: ["$quotaReservations", []] },
              [reservationId],
            ],
          },
          quotaReservationDetails: {
            $concatArrays: [
              { $ifNull: ["$quotaReservationDetails", []] },
              [{
                reservationId,
                createdAt: now,
                lastHeartbeatAt: now,
                leaseExpiresAt: new Date(
                  now.getTime() + RESERVATION_LEASE_MS
                ),
                dailyKey: today,
                monthlyKey: month,
                state: "pending",
                downloadId: null,
              }],
            ],
          },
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
    reservationId,
  };
};

// Release quota after a failed download
const releaseQuota = async (
  subscriptionId,
  reservationId,
  today,
  month,
  cleanupClaimId
) => {
  const filter = {
    _id: subscriptionId,
    quotaReservations: reservationId,
  };

  if (cleanupClaimId) {
    filter.quotaReservationDetails = {
      $elemMatch: {
        reservationId,
        dailyKey: today,
        monthlyKey: month,
        state: "cleaning",
        cleanupClaimId,
      },
    };
  } else {
    filter.quotaReservationDetails = {
      $elemMatch: {
        reservationId,
        dailyKey: today,
        monthlyKey: month,
        state: { $in: ["pending", "active"] },
      },
    };
  }

  return Subscription.updateOne(
    filter,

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

          quotaReservations: {
            $filter: {
              input: { $ifNull: ["$quotaReservations", []] },
              as: "reservation",
              cond: { $ne: ["$$reservation", reservationId] },
            },
          },

          quotaReservationDetails: {
            $filter: {
              input: { $ifNull: ["$quotaReservationDetails", []] },
              as: "reservation",
              cond: {
                $ne: ["$$reservation.reservationId", reservationId],
              },
            },
          },
        },
      },
    ]
  );
};

const finalizeQuotaReservation = async (
  subscriptionId,
  reservationId,
  cleanupClaimId
) => {
  const reservationFilter = cleanupClaimId
    ? { reservationId, state: "cleaning", cleanupClaimId }
    : { reservationId, state: "active" };

  await Subscription.updateOne(
    {
      _id: subscriptionId,
      quotaReservations: reservationId,
      quotaReservationDetails: { $elemMatch: reservationFilter },
    },
    [
      {
        $set: {
          quotaReservations: {
            $filter: {
              input: { $ifNull: ["$quotaReservations", []] },
              as: "reservation",
              cond: { $ne: ["$$reservation", reservationId] },
            },
          },
          quotaReservationDetails: {
            $filter: {
              input: { $ifNull: ["$quotaReservationDetails", []] },
              as: "reservation",
              cond: {
                $ne: ["$$reservation.reservationId", reservationId],
              },
            },
          },
        },
      },
    ]
  );
};

const attachDownloadToReservation = async (
  subscriptionId,
  reservationId,
  downloadId
) => {
  const result = await Subscription.updateOne(
    {
      _id: subscriptionId,
      quotaReservations: reservationId,
      quotaReservationDetails: {
        $elemMatch: {
          reservationId,
          state: "pending",
          leaseExpiresAt: { $gt: new Date() },
        },
      },
    },
    {
      $set: {
        "quotaReservationDetails.$.downloadId": downloadId,
        "quotaReservationDetails.$.state": "active",
      },
    }
  );

  if (result.modifiedCount !== 1) {
    throw new Error("Download quota reservation is no longer active");
  }
};

const refreshQuotaReservation = async (
  subscriptionId,
  reservationId
) => {
  await Subscription.updateOne(
    {
      _id: subscriptionId,
      quotaReservations: reservationId,
      quotaReservationDetails: {
        $elemMatch: {
          reservationId,
          state: "active",
        },
      },
    },
    {
      $set: {
        "quotaReservationDetails.$.lastHeartbeatAt": new Date(),
        "quotaReservationDetails.$.leaseExpiresAt": new Date(
          Date.now() + RESERVATION_LEASE_MS
        ),
      },
    }
  );
};

const claimStaleQuotaReservation = async (
  subscriptionId,
  reservationId,
  expiredBefore
) => {
  const cleanupClaimId = randomUUID();
  const cleanupClaimExpiresAt = new Date(
    Date.now() + RESERVATION_LEASE_MS
  );
  const result = await Subscription.updateOne(
    {
      _id: subscriptionId,
      quotaReservations: reservationId,
      quotaReservationDetails: {
        $elemMatch: {
          reservationId,
          $or: [
            {
              state: "pending",
              leaseExpiresAt: { $lt: expiredBefore },
            },
            {
              state: "cleaning",
              cleanupClaimExpiresAt: { $lt: expiredBefore },
            },
          ],
        },
      },
    },
    {
      $set: {
        "quotaReservationDetails.$.state": "cleaning",
        "quotaReservationDetails.$.cleanupClaimId": cleanupClaimId,
        "quotaReservationDetails.$.cleanupClaimExpiresAt":
          cleanupClaimExpiresAt,
      },
    }
  );

  return { result, cleanupClaimId };
};

const inspectLegacyReservations = async () => {
  if (legacyReservationInspectionComplete) return;

  const subscriptions = await Subscription.find({
    quotaReservations: { $exists: true, $ne: [] },
  }).select("quotaReservations quotaReservationDetails");

  let legacyReservationCount = 0;
  let incompleteMetadataCount = 0;
  for (const subscription of subscriptions) {
    const details = subscription.quotaReservationDetails || [];
    const reservationsWithDetails = new Set();
    for (const reservation of details) {
      reservationsWithDetails.add(reservation.reservationId);
      if (
        !reservation.leaseExpiresAt ||
        typeof reservation.dailyKey !== "string" ||
        typeof reservation.monthlyKey !== "string"
      ) {
        incompleteMetadataCount += 1;
      }
    }

    legacyReservationCount += (subscription.quotaReservations || []).filter(
      (reservationId) => !reservationsWithDetails.has(reservationId)
    ).length;
  }

  legacyReservationInspectionComplete = true;
  if (legacyReservationCount > 0 || incompleteMetadataCount > 0) {
    console.warn(
      `Found ${legacyReservationCount} legacy download reservation(s) without metadata and ${incompleteMetadataCount} reservation(s) with incomplete lease metadata; preserving them for manual reconciliation.`
    );
  }
};

export const cleanupStaleDownloadReservations = async () => {
  if (staleReservationCleanupRunning) return;

  staleReservationCleanupRunning = true;
  const expiredBefore = new Date();

  try {
    await inspectLegacyReservations();

    // Active transfers are never reclaimed based on heartbeat expiry alone.
    const subscriptions = await Subscription.find({
      quotaReservationDetails: {
        $elemMatch: {
          $or: [
            {
              state: "pending",
              leaseExpiresAt: { $lt: expiredBefore },
            },
            {
              state: "cleaning",
              cleanupClaimExpiresAt: { $lt: expiredBefore },
            },
          ],
        },
      },
    }).select("_id userId quotaReservationDetails");

    for (const subscription of subscriptions) {
      for (const reservation of subscription.quotaReservationDetails) {
        const leaseExpired =
          reservation.state === "pending" &&
          reservation.leaseExpiresAt &&
          reservation.leaseExpiresAt < expiredBefore;
        const cleanupLeaseExpired =
          reservation.state === "cleaning" &&
          reservation.cleanupClaimExpiresAt &&
          reservation.cleanupClaimExpiresAt < expiredBefore;

        if (!leaseExpired && !cleanupLeaseExpired) {
          continue;
        }

        if (
          typeof reservation.dailyKey !== "string" ||
          !/^\d{4}-\d{2}-\d{2}$/.test(reservation.dailyKey) ||
          typeof reservation.monthlyKey !== "string" ||
          !/^\d{4}-\d{2}$/.test(reservation.monthlyKey)
        ) {
          console.warn(
            `Preserving reservation ${reservation.reservationId} without valid quota metadata.`
          );
          continue;
        }

        try {
          const { result: claimResult, cleanupClaimId } =
            await claimStaleQuotaReservation(
              subscription._id,
              reservation.reservationId,
              expiredBefore
            );

          if (claimResult.matchedCount !== 1) {
            continue;
          }

          const downloadQuery = reservation.downloadId
            ? {
                _id: reservation.downloadId,
                userId: subscription.userId,
              }
            : {
                userId: subscription.userId,
                quotaReservationId: reservation.reservationId,
              };
          let download = await Download.findOne(downloadQuery).select(
            "status"
          );

          if (download?.status === "completed") {
            await finalizeQuotaReservation(
              subscription._id,
              reservation.reservationId,
              cleanupClaimId
            );
            continue;
          }

          if (download?.status === "pending") {
            const failResult = await Download.updateOne(
              {
                _id: download._id,
                userId: subscription.userId,
                status: "pending",
              },
              {
                $set: {
                  status: "failed",
                  errorMessage: "Download expired after remaining pending",
                },
              }
            );

            if (failResult.modifiedCount !== 1) {
              download = await Download.findOne({
                _id: download._id,
                userId: subscription.userId,
              }).select("status");

              if (download?.status === "completed") {
                await finalizeQuotaReservation(
                  subscription._id,
                  reservation.reservationId,
                  cleanupClaimId
                );
                continue;
              }
            }
          }

          const releaseResult = await releaseQuota(
            subscription._id,
            reservation.reservationId,
            reservation.dailyKey,
            reservation.monthlyKey,
            cleanupClaimId
          );

          if (releaseResult.modifiedCount !== 1) continue;

          console.info(
            `Released stale download reservation ${reservation.reservationId}`
          );
        } catch (error) {
          console.error(
            `Stale download reservation cleanup failed for ${reservation.reservationId}:`,
            error
          );
        }
      }
    }
  } finally {
    staleReservationCleanupRunning = false;
  }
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
  let quotaReservationId;
  let quotaHeartbeatTimer;

  try {
    if (!req.user?._id) {
      return res.status(401).json({
        success: false,
        message: "Authentication required",
      });
    }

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
    const subscription = await getOrCreateActiveSubscription(userId);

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
    const retryDownloadId =
      typeof req.query.downloadRecordId === "string"
        ? req.query.downloadRecordId
        : "";

    if (
      retryDownloadId &&
      !mongoose.Types.ObjectId.isValid(retryDownloadId)
    ) {
      return res.status(400).json({
        success: false,
        message: "Invalid download record ID",
      });
    }

    // Find a download explicitly selected by the current user, or the
    // existing same-day record. The explicit ownership checks prevent
    // another user from retrying this download.
    let existingDownload = null;

    if (retryDownloadId) {
      existingDownload = await Download.findOne({
        _id: retryDownloadId,
        userId,
        videoId,
        status: "failed",
      });

      if (!existingDownload) {
        return res.status(404).json({
          success: false,
          message: "Failed download record not found",
        });
      }
    } else {
      existingDownload = await Download.findOne({
        userId,
        downloadKey,
      });

      if (!existingDownload) {
        const previousFailedDownload = await Download.exists({
          userId,
          videoId,
          status: "failed",
        });

        if (previousFailedDownload) {
          return res.status(400).json({
            success: false,
            message: "Download record ID is required to retry a previous failed download",
          });
        }
      }
    }

    // Block pending and completed duplicate requests.
    if (existingDownload && existingDownload.status !== "failed") {
      return res.status(409).json({
        success: false,
        message: "You have already requested this video today",
        status: existingDownload.status,
      });
    }

    // A failed retry reuses the old history record but gets the new
    // same-day key. This prevents a second pending/completed request
    // while preserving the original download history entry.
    if (existingDownload && existingDownload.status === "failed") {
      const activeDownload = await Download.findOne({
        userId,
        downloadKey,
        _id: { $ne: existingDownload._id },
        status: { $in: ["pending", "completed"] },
      });

      if (activeDownload) {
        return res.status(409).json({
          success: false,
          message: "You have already requested this video today",
          status: activeDownload.status,
        });
      }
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
    quotaReservationId = reservation.reservationId;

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
            completedAt: null,
            status: "pending",
            fileName: selectedVideo.filename,
            fileSize: fileStats.size,
            subscriptionPlan: plan,
            ipAddress,
            deviceInfo,
            browser,
            errorMessage: "",
            downloadKey,
            quotaReservationId,
          },
        },

        { new: true }
      );

      // Another retry may already be running
      if (!downloadRecord) {
        await releaseQuota(
          subscriptionId,
          quotaReservationId,
          quotaDate,
          quotaMonth
        );
        quotaReserved = false;

        return res.status(409).json({
          success: false,
          message: "This download is already being processed",
        });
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
        quotaReservationId,
      });
    }

    await attachDownloadToReservation(
      subscriptionId,
      quotaReservationId,
      downloadRecord._id
    );

    quotaHeartbeatTimer = setInterval(() => {
      refreshQuotaReservation(
        subscriptionId,
        quotaReservationId
      ).catch((error) => {
        console.error("Download quota heartbeat error:", error);
      });
    }, RESERVATION_HEARTBEAT_INTERVAL_MS);
    quotaHeartbeatTimer.unref?.();

    // Send video file
    return res.download(
      filePath,
      selectedVideo.filename,

      async (error) => {
        clearInterval(quotaHeartbeatTimer);

        try {
          if (error) {
            await Download.updateOne(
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

            await releaseQuota(
              subscriptionId,
              quotaReservationId,
              quotaDate,
              quotaMonth
            );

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
          const completionResult = await Download.updateOne(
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

          if (completionResult.modifiedCount === 1) {
            await finalizeQuotaReservation(
              subscriptionId,
              quotaReservationId
            );
          } else {
            const currentDownload = await Download.findById(
              downloadRecord._id
            ).select("status");

            if (currentDownload?.status === "completed") {
              await finalizeQuotaReservation(
                subscriptionId,
                quotaReservationId
              );
            }
          }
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
    clearInterval(quotaHeartbeatTimer);

    // Mark failed and release reserved quota
    if (quotaReserved) {
      if (downloadRecord) {
        await Download.updateOne(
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
        ).catch(console.error);
      }

      await releaseQuota(
        subscriptionId,
        quotaReservationId,
        quotaDate,
        quotaMonth
      ).catch(console.error);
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
