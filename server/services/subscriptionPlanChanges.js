import Subscription, { PLAN_LIMITS } from "../Modals/Subscription.js";
import { addCalendarMonths } from "../utils/addCalendarMonths.js";
import { activateScheduledSubscription } from "./subscriptionLifecycle.js";

const PLAN_RANKS = {
  Free: 0,
  Bronze: 1,
  Silver: 2,
  Gold: 3,
};

const BILLING_CYCLE_MONTHS = {
  monthly: 1,
  quarterly: 3,
  yearly: 12,
};

const withSession = (query, session) =>
  session && typeof query.session === "function"
    ? query.session(session)
    : query;

const findOne = async (model, filter, session) =>
  withSession(model.findOne(filter), session);

const findMany = async (model, filter, session, sort) => {
  let query = model.find(filter);
  if (sort && typeof query.sort === "function") query = query.sort(sort);
  return withSession(query, session);
};

const getSubscriptionDuration = (billingCycle) =>
  BILLING_CYCLE_MONTHS[billingCycle];

export const rebaseScheduledSubscriptions = async ({
  userId,
  firstStartDate,
  subscriptionModel = Subscription,
  paymentModel,
  session,
}) => {
  const scheduledSubscriptions = await findMany(
    subscriptionModel,
    { userId, status: "scheduled" },
    session,
    { startDate: 1, _id: 1 }
  );
  if (scheduledSubscriptions.length === 0) return;

  const paymentIds = scheduledSubscriptions
    .map((subscription) => subscription.paymentId)
    .filter(Boolean);
  const scheduledPayments = await findMany(
    paymentModel,
    { _id: { $in: paymentIds } },
    session
  );
  const billingCycles = new Map(
    scheduledPayments.map((payment) => [
      String(payment._id),
      payment.billingCycle,
    ])
  );

  let nextStartDate = firstStartDate;
  for (const subscription of scheduledSubscriptions) {
    const durationMonths = getSubscriptionDuration(
      billingCycles.get(String(subscription.paymentId))
    );
    if (!durationMonths) {
      throw new Error(
        `Scheduled subscription ${subscription._id} has no valid billing cycle.`
      );
    }

    const expiryDate = addCalendarMonths(nextStartDate, durationMonths);
    const updated = await subscriptionModel.updateOne(
      { _id: subscription._id, status: "scheduled" },
      { $set: { startDate: nextStartDate, expiryDate } },
      session ? { session } : {}
    );
    if (updated.matchedCount !== 1) {
      throw new Error(
        `Scheduled subscription ${subscription._id} changed during renewal.`
      );
    }
    nextStartDate = expiryDate;
  }
};

export const createPaidSubscriptionFromPayment = async ({
  userId,
  payment,
  now = new Date(),
  session,
  subscriptionModel = Subscription,
  paymentModel,
}) => {
  const existingSubscription = await findOne(
    subscriptionModel,
    { userId, paymentId: payment._id },
    session
  );
  if (existingSubscription) return existingSubscription;

  const durationMonths = getSubscriptionDuration(payment.billingCycle);
  const planLimits = PLAN_LIMITS[payment.plan];
  if (!durationMonths || !planLimits) {
    throw new Error("Invalid subscription configuration.");
  }

  let currentSubscription = await findOne(
    subscriptionModel,
    { userId, status: "active" },
    session
  );
  while (
    currentSubscription?.expiryDate &&
    currentSubscription.expiryDate <= now
  ) {
    const expired = await subscriptionModel.updateOne(
      {
        _id: currentSubscription._id,
        status: "active",
        expiryDate: { $lte: now },
      },
      {
        $set: {
          status: "expired",
          cancelAtPeriodEnd: false,
        },
      },
      session ? { session } : {}
    );
    if (expired.modifiedCount !== 1) {
      throw new Error("Active subscription changed during payment verification.");
    }
    currentSubscription = await activateScheduledSubscription(userId, {
      subscriptionModel,
      now,
      session,
    });
  }
  if (!currentSubscription) {
    currentSubscription = await activateScheduledSubscription(userId, {
      subscriptionModel,
      now,
      session,
    });
  }

  const hasFutureValidity =
    currentSubscription?.expiryDate &&
    currentSubscription.expiryDate > now;
  const isDowngrade =
    hasFutureValidity &&
    PLAN_RANKS[currentSubscription.plan] !== undefined &&
    PLAN_RANKS[payment.plan] < PLAN_RANKS[currentSubscription.plan];

  let status = "active";
  let startDate = now;
  let validityStart =
    hasFutureValidity ? currentSubscription.expiryDate : now;
  let expiryDate;

  if (isDowngrade) {
    const lock = await subscriptionModel.updateOne(
      { _id: currentSubscription._id, status: "active" },
      { $inc: { planChangeVersion: 1 } },
      session ? { session } : {}
    );
    if (lock.matchedCount !== 1) {
      throw new Error("Active subscription changed during downgrade scheduling.");
    }

    const scheduledSubscriptions = await findMany(
      subscriptionModel,
      { userId, status: "scheduled" },
      session,
      { expiryDate: -1, _id: -1 }
    );
    for (const scheduledSubscription of scheduledSubscriptions) {
      if (scheduledSubscription.expiryDate > validityStart) {
        validityStart = scheduledSubscription.expiryDate;
      }
    }
    status = "scheduled";
    startDate = validityStart;
    expiryDate = addCalendarMonths(startDate, durationMonths);
  } else {
    expiryDate = addCalendarMonths(validityStart, durationMonths);
    await subscriptionModel.updateMany(
      { userId, status: "active" },
      {
        $set: {
          status: "expired",
          cancelAtPeriodEnd: false,
        },
      },
      session ? { session } : {}
    );
    await rebaseScheduledSubscriptions({
      userId,
      firstStartDate: expiryDate,
      subscriptionModel,
      paymentModel,
      session,
    });
  }

  const subscriptionData = {
    userId,
    paymentId: payment._id,
    plan: payment.plan,
    status,
    startDate,
    expiryDate,
    dailyDownloadLimit: planLimits.daily,
    monthlyDownloadLimit: planLimits.monthly,
    dailyDownloadsUsed: 0,
    monthlyDownloadsUsed: 0,
    dailyUsageDate: "",
    monthlyUsageMonth: "",
    cancelAtPeriodEnd: false,
  };
  const createOptions = session ? { session } : {};
  const [subscription] = await subscriptionModel.create(
    [subscriptionData],
    createOptions
  );
  return subscription;
};
