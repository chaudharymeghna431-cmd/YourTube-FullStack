import Subscription, {
  PLAN_LIMITS,
} from "../Modals/Subscription.js";
import { getOrCreateActiveSubscription } from "../services/subscriptionLifecycle.js";

// Get UTC date keys
const getDateKeys = () => {
  const now = new Date();

  return {
    today: now.toISOString().slice(0, 10),
    month: now.toISOString().slice(0, 7),
  };
};

// Reset daily and monthly download quotas
const resetQuota = async (subscriptionId, today, month) => {
  return await Subscription.findByIdAndUpdate(
    subscriptionId,
    [
      {
        $set: {
          dailyDownloadsUsed: {
            $cond: [
              { $eq: ["$dailyUsageDate", today] },
              { $ifNull: ["$dailyDownloadsUsed", 0] },
              0,
            ],
          },

          monthlyDownloadsUsed: {
            $cond: [
              { $eq: ["$monthlyUsageMonth", month] },
              { $ifNull: ["$monthlyDownloadsUsed", 0] },
              0,
            ],
          },

          dailyUsageDate: today,
          monthlyUsageMonth: month,
        },
      },
    ],
    { new: true }
  );
};

// GET SUBSCRIPTION DETAILS
export const getSubscriptionDetails = async (req, res) => {
  try {
    const userId = req.user._id;

    let subscription = await getOrCreateActiveSubscription(userId);

    const { today, month } = getDateKeys();

    subscription = await resetQuota(
      subscription._id,
      today,
      month
    );

    if (!subscription) {
      return res.status(404).json({
        success: false,
        message: "Subscription not found",
      });
    }

    const now = new Date();

    const remainingValidityDays = subscription.expiryDate
      ? Math.max(
          0,
          Math.ceil(
            (new Date(subscription.expiryDate) - now) /
              (1000 * 60 * 60 * 24)
          )
        )
      : null;

    const dailyLimit = subscription.dailyDownloadLimit;
    const monthlyLimit = subscription.monthlyDownloadLimit;

    const dailyUsed = subscription.dailyDownloadsUsed || 0;
    const monthlyUsed = subscription.monthlyDownloadsUsed || 0;

    return res.status(200).json({
      success: true,

      subscription: {
        plan: subscription.plan,
        status: subscription.status,

        cancelAtPeriodEnd:
          subscription.cancelAtPeriodEnd || false,

        cancelledAt: subscription.cancelledAt || null,
        startDate: subscription.startDate,
        expiryDate: subscription.expiryDate,

        remainingValidityDays,

        nextRenewalDate: subscription.expiryDate,
      },

      quota: {
        dailyLimit,
        dailyUsed,
        dailyRemaining: Math.max(
          0,
          dailyLimit - dailyUsed
        ),

        monthlyLimit,
        monthlyUsed,
        monthlyRemaining: Math.max(
          0,
          monthlyLimit - monthlyUsed
        ),
      },
    });
  } catch (error) {
    console.error("Subscription details error:", error);

    return res.status(500).json({
      success: false,
      message: "Unable to fetch subscription details",
    });
  }
};

export const getSubscriptionHistory = async (req, res) => {
  try {
    const page = req.query.page === undefined ? 1 : Number(req.query.page);
    const requestedLimit =
      req.query.limit === undefined ? 20 : Number(req.query.limit);

    if (
      !Number.isSafeInteger(page) ||
      page < 1 ||
      !Number.isSafeInteger(requestedLimit) ||
      requestedLimit < 1
    ) {
      return res.status(400).json({
        success: false,
        message: "Invalid subscription history pagination",
      });
    }

    const limit = Math.min(requestedLimit, 50);
    const filter = { userId: req.user._id };
    const [subscriptions, total] = await Promise.all([
      Subscription.find(filter)
        .select(
          "plan startDate expiryDate status cancelAtPeriodEnd cancelledAt cancellationReason paymentId"
        )
        .sort({ startDate: -1, _id: -1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .populate({ path: "paymentId", select: "billingCycle" })
        .lean(),
      Subscription.countDocuments(filter),
    ]);

    return res.status(200).json({
      success: true,
      subscriptions: subscriptions.map((subscription) => ({
        _id: subscription._id,
        plan: subscription.plan,
        startDate: subscription.startDate,
        expiryDate: subscription.expiryDate,
        status: subscription.status,
        billingCycle: subscription.paymentId?.billingCycle || null,
        cancelAtPeriodEnd: subscription.cancelAtPeriodEnd || false,
        cancelledAt: subscription.cancelledAt || null,
        cancellationReason: subscription.cancellationReason || null,
      })),
      pagination: {
        page,
        limit,
        total,
        totalPages: Math.ceil(total / limit),
      },
    });
  } catch (error) {
    console.error("Subscription history error:", error);

    return res.status(500).json({
      success: false,
      message: "Unable to fetch subscription history",
    });
  }
};

// ACTIVATE SUBSCRIPTION
// Paid subscriptions can only be activated through verified payment
export const activateSubscription = async (req, res) => {
  try {
    const { plan } = req.body;

    if (!plan || !PLAN_LIMITS[plan]) {
      return res.status(400).json({
        success: false,
        message: "Invalid subscription plan",
      });
    }

    if (plan !== "Free") {
      return res.status(403).json({
        success: false,
        message: "Paid plans require verified payment",
      });
    }

    return res.status(400).json({
      success: false,
      message: "Free subscription is assigned automatically",
    });
  } catch (error) {
    console.error("Subscription activation error:", error);

    return res.status(500).json({
      success: false,
      message: "Unable to process subscription request",
    });
  }
};

// CANCEL SUBSCRIPTION AT PERIOD END
export const cancelSubscription = async (req, res) => {
  try {
    const userId = req.user._id;
    const { reason } = req.body;
    const now = new Date();

    let subscription = await Subscription.findOneAndUpdate(
      {
        userId,
        status: "active",
        plan: {
          $in: Object.keys(PLAN_LIMITS).filter((plan) => plan !== "Free"),
        },
        expiryDate: { $gt: now },
        cancelAtPeriodEnd: { $ne: true },
      },
      {
        $set: {
          cancelAtPeriodEnd: true,
          cancelledAt: now,
          cancellationReason:
            typeof reason === "string"
              ? reason.trim().slice(0, 500)
              : "",
        },
      },
      { new: true }
    );

    if (!subscription) {
      subscription = await Subscription.findOne({
        userId,
        status: "active",
      });
    }

    if (!subscription || subscription.plan === "Free") {
      return res.status(400).json({
        success: false,
        message: "No paid subscription available to cancel",
      });
    }

    if (!subscription.expiryDate) {
      return res.status(400).json({
        success: false,
        message: "Subscription expiry date is missing",
      });
    }

    if (subscription.expiryDate <= new Date()) {
      return res.status(400).json({
        success: false,
        message: "Subscription has already expired",
      });
    }

    if (!subscription.cancelAtPeriodEnd) {
      return res.status(409).json({
        success: false,
        message: "Unable to schedule subscription cancellation",
      });
    }

    return res.status(200).json({
      success: true,
      message: "Subscription cancellation scheduled successfully",
      expiryDate: subscription.expiryDate,
      cancelAtPeriodEnd: true,
      cancelledAt: subscription.cancelledAt,
      cancellationReason: subscription.cancellationReason,
    });
  } catch (error) {
    console.error("Subscription cancellation error:", error);

    return res.status(500).json({
      success: false,
      message: "Unable to cancel subscription",
    });
  }
};