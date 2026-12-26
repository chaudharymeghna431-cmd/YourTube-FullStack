import Subscription, { PLAN_LIMITS } from "../Modals/Subscription.js";

const PAID_PLANS = Object.keys(PLAN_LIMITS).filter((plan) => plan !== "Free");

export const createFreeSubscription = async (
  userId,
  { subscriptionModel = Subscription, now = new Date() } = {}
) => {
  try {
    return await subscriptionModel.create({
      userId,
      plan: "Free",
      status: "active",
      startDate: now,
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
      const activeSubscription = await subscriptionModel.findOne({
        userId,
        status: "active",
      });
      if (activeSubscription) return activeSubscription;
    }

    throw error;
  }
};

export const activateScheduledSubscription = async (
  userId,
  {
    subscriptionModel = Subscription,
    now = new Date(),
    session,
  } = {}
) => {
  const activeQuery = subscriptionModel.findOne({
    userId,
    status: "active",
  });
  const active = await (
    session && typeof activeQuery.session === "function"
      ? activeQuery.session(session)
      : activeQuery
  );
  if (active) return active;

  try {
    return await subscriptionModel.findOneAndUpdate(
      {
        userId,
        status: "scheduled",
        startDate: { $lte: now },
      },
      { $set: { status: "active" } },
      {
        new: true,
        sort: { startDate: 1, _id: 1 },
        ...(session ? { session } : {}),
      }
    );
  } catch (error) {
    if (error.code !== 11000 || session) throw error;

    const racedActiveQuery = subscriptionModel.findOne({
      userId,
      status: "active",
    });
    const racedActive = await (
      session && typeof racedActiveQuery.session === "function"
        ? racedActiveQuery.session(session)
        : racedActiveQuery
    );
    if (racedActive) return racedActive;
    throw error;
  }
};

export const getOrCreateActiveSubscription = async (
  userId,
  { subscriptionModel = Subscription, now = new Date() } = {}
) => {
  const expiredAt = (subscription) =>
    subscription?.plan !== "Free" &&
    subscription?.expiryDate &&
    subscription.expiryDate <= now;

  while (true) {
    let subscription = await subscriptionModel.findOne({
      userId,
      status: "active",
    });

    if (subscription && !expiredAt(subscription)) return subscription;

    if (subscription) {
      const result = await subscriptionModel.updateOne(
        {
          _id: subscription._id,
          userId,
          status: "active",
          expiryDate: { $lte: now },
        },
        {
          $set: {
            status: "expired",
            cancelAtPeriodEnd: false,
          },
        }
      );
      if (result.modifiedCount !== 1) {
        const currentSubscription = await subscriptionModel.findOne({
          userId,
          status: "active",
        });
        if (currentSubscription && !expiredAt(currentSubscription)) {
          return currentSubscription;
        }
        if (currentSubscription) {
          throw new Error("Unable to expire the current subscription.");
        }
      }
    }

    subscription = await activateScheduledSubscription(userId, {
      subscriptionModel,
      now,
    });
    if (subscription && expiredAt(subscription)) continue;
    if (subscription) return subscription;

    const racedActiveSubscription = await subscriptionModel.findOne({
      userId,
      status: "active",
    });
    if (racedActiveSubscription) continue;

    return createFreeSubscription(userId, { subscriptionModel, now });
  }
};

export const expireSubscriptions = async ({
  subscriptionModel = Subscription,
  now = new Date(),
} = {}) => {
  const expiredPaidSubscriptionFilter = {
    plan: { $in: PAID_PLANS },
    status: { $in: ["active", "expired"] },
    expiryDate: { $ne: null, $lte: now },
  };
  const expiredUserIds = await subscriptionModel.distinct(
    "userId",
    expiredPaidSubscriptionFilter
  );
  const dueScheduledUserIds = await subscriptionModel.distinct(
    "userId",
    {
      status: "scheduled",
      startDate: { $lte: now },
    }
  );

  const result = await subscriptionModel.updateMany(
    {
      ...expiredPaidSubscriptionFilter,
      status: "active",
    },
    {
      $set: {
        status: "expired",
        cancelAtPeriodEnd: false,
      },
    }
  );

  const processedUserIds = new Map(
    [...expiredUserIds, ...dueScheduledUserIds].map((userId) => [
      String(userId),
      userId,
    ])
  );

  for (const userId of processedUserIds.values()) {
    await getOrCreateActiveSubscription(userId, {
      subscriptionModel,
      now,
    });
  }

  return {
    expiredCount: result.modifiedCount,
    processedUserCount: processedUserIds.size,
  };
};

const SUBSCRIPTION_EXPIRY_INTERVAL_MS = 60 * 1000;
let expirySweepRunning = false;

export const startSubscriptionExpiryScheduler = () => {
  const runExpirySweep = async () => {
    if (expirySweepRunning) return;
    expirySweepRunning = true;
    try {
      await expireSubscriptions();
    } catch (error) {
      console.error(
        "Subscription expiry sweep failed:",
        error.code || error.name || "UNKNOWN"
      );
    } finally {
      expirySweepRunning = false;
    }
  };

  void runExpirySweep();
  const interval = setInterval(
    runExpirySweep,
    SUBSCRIPTION_EXPIRY_INTERVAL_MS
  );
  interval.unref?.();
  return interval;
};
