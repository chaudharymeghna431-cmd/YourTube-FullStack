import Subscription, {
  PLAN_LIMITS,
} from "../Modals/Subscription.js";

// Get UTC date keys
const getDateKeys = () => {
  const now = new Date();

  return {
    today: now.toISOString().slice(0, 10),
    month: now.toISOString().slice(0, 7),
  };
};

// Create Free subscription
const createFreeSubscription = async (userId) => {
  try {
    return await Subscription.create({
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

      cancelAtPeriodEnd: false,
    });
  } catch (error) {
    if (error.code === 11000) {
      const existing = await Subscription.findOne({
        userId,
        status: "active",
      });

      if (existing) return existing;
    }

    throw error;
  }
};

// Get active subscription or assign Free plan
const getOrCreateSubscription = async (userId) => {
  let subscription = await Subscription.findOne({
    userId,
    status: "active",
  }).sort({ createdAt: -1 });

  const now = new Date();

  // Handle expired subscription
  if (
    subscription &&
    subscription.expiryDate &&
    subscription.expiryDate <= now
  ) {
    subscription.status = "expired";
    subscription.cancelAtPeriodEnd = false;

    await subscription.save();

    subscription = null;
  }

  // Automatically assign Free plan
  if (!subscription) {
    subscription = await createFreeSubscription(userId);
  }

  return subscription;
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

    let subscription = await getOrCreateSubscription(userId);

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

    const subscription = await getOrCreateSubscription(userId);

    if (subscription.plan === "Free") {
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

    if (subscription.cancelAtPeriodEnd) {
      return res.status(400).json({
        success: false,
        message: "Cancellation is already scheduled",
      });
    }

    subscription.cancelAtPeriodEnd = true;
    subscription.cancelledAt = new Date();

    subscription.cancellationReason =
      typeof reason === "string"
        ? reason.trim().slice(0, 500)
        : "";

    await subscription.save();

    return res.status(200).json({
      success: true,
      message: "Subscription cancellation scheduled successfully",
      expiryDate: subscription.expiryDate,
      cancelAtPeriodEnd: true,
    });
  } catch (error) {
    console.error("Subscription cancellation error:", error);

    return res.status(500).json({
      success: false,
      message: "Unable to cancel subscription",
    });
  }
};