import assert from "node:assert/strict";
import test from "node:test";
import { PLAN_LIMITS } from "../Modals/Subscription.js";
import { expireSubscriptions } from "../services/subscriptionLifecycle.js";

const createSubscriptionModel = (initialSubscriptions = []) => {
  const subscriptions = initialSubscriptions.map((subscription) => ({
    ...subscription,
  }));
  let activeLookups = 0;
  let releaseActiveLookups;
  const activeLookupGate = new Promise((resolve) => {
    releaseActiveLookups = resolve;
  });
  let gateConcurrentLookups = false;

  const matches = (subscription, filter) => {
    if (filter._id && subscription._id !== filter._id) return false;
    if (filter.userId && subscription.userId !== filter.userId) return false;
    if (
      filter.status &&
      (typeof filter.status === "string"
        ? subscription.status !== filter.status
        : !filter.status.$in.includes(subscription.status))
    ) {
      return false;
    }
    if (
      filter.plan &&
      !filter.plan.$in.includes(subscription.plan)
    ) {
      return false;
    }
    if (filter.expiryDate) {
      if (
        !(subscription.expiryDate instanceof Date) ||
        (filter.expiryDate.$lte &&
          subscription.expiryDate > filter.expiryDate.$lte) ||
        (filter.expiryDate.$gt &&
          subscription.expiryDate <= filter.expiryDate.$gt)
      ) {
        return false;
      }
    }
    if (
      filter.startDate &&
      (!(subscription.startDate instanceof Date) ||
        subscription.startDate > filter.startDate.$lte)
    ) {
      return false;
    }
    return true;
  };

  return {
    subscriptions,
    enableConcurrentLookupGate() {
      gateConcurrentLookups = true;
    },
    async distinct(field, filter) {
      return [
        ...new Set(
          subscriptions
            .filter((subscription) => matches(subscription, filter))
            .map((subscription) => subscription[field])
        ),
      ];
    },
    async updateMany(filter, update) {
      let modifiedCount = 0;
      for (const subscription of subscriptions) {
        if (matches(subscription, filter)) {
          Object.assign(subscription, update.$set);
          modifiedCount += 1;
        }
      }
      return { modifiedCount };
    },
    async updateOne(filter, update) {
      const subscription = subscriptions.find((candidate) =>
        matches(candidate, filter)
      );
      if (!subscription) return { matchedCount: 0, modifiedCount: 0 };
      Object.assign(subscription, update.$set);
      if (update.$inc) {
        for (const [field, increment] of Object.entries(update.$inc)) {
          subscription[field] = (subscription[field] || 0) + increment;
        }
      }
      return { matchedCount: 1, modifiedCount: 1 };
    },
    async findOneAndUpdate(filter, update, options = {}) {
      let candidates = subscriptions.filter((candidate) =>
        matches(candidate, filter)
      );
      if (options.sort) {
        const [field, direction] = Object.entries(options.sort)[0];
        candidates = candidates.sort(
          (left, right) =>
            direction * (left[field].getTime() - right[field].getTime())
        );
      }
      const subscription = candidates[0];
      if (!subscription) return null;
      if (
        update.$set?.status === "active" &&
        subscriptions.some(
          (existing) =>
            existing.userId === subscription.userId &&
            existing.status === "active"
        )
      ) {
        const error = new Error("Duplicate active subscription");
        error.code = 11000;
        throw error;
      }
      Object.assign(subscription, update.$set);
      return subscription;
    },
    async findOne(filter) {
      if (gateConcurrentLookups && filter.status === "active") {
        activeLookups += 1;
        if (activeLookups === 2) releaseActiveLookups();
        if (activeLookups <= 2) await activeLookupGate;
      }
      return subscriptions.find((subscription) =>
        matches(subscription, filter)
      ) || null;
    },
    async create(subscription) {
      await new Promise((resolve) => setImmediate(resolve));
      if (
        subscriptions.some(
          (existing) =>
            existing.userId === subscription.userId &&
            existing.status === "active"
        )
      ) {
        const error = new Error("Duplicate active subscription");
        error.code = 11000;
        throw error;
      }
      const created = {
        ...subscription,
        _id: `subscription-${subscriptions.length + 1}`,
      };
      subscriptions.push(created);
      return created;
    },
  };
};

const expiredPaidSubscription = (overrides = {}) => ({
  userId: "user-1",
  plan: "Gold",
  status: "active",
  expiryDate: new Date("2026-01-01T00:00:00.000Z"),
  cancelAtPeriodEnd: true,
  paymentId: "payment-1",
  ...overrides,
});

test("expires subscriptions at the expiry boundary and creates Free access", async () => {
  const model = createSubscriptionModel([
    expiredPaidSubscription(),
    expiredPaidSubscription({
      userId: "user-2",
      expiryDate: new Date("2026-01-01T00:00:00.001Z"),
    }),
  ]);
  const now = new Date("2026-01-01T00:00:00.000Z");

  const result = await expireSubscriptions({
    subscriptionModel: model,
    now,
  });

  assert.equal(result.expiredCount, 1);
  assert.equal(model.subscriptions[0].status, "expired");
  assert.equal(model.subscriptions[0].cancelAtPeriodEnd, false);
  assert.equal(model.subscriptions[0].paymentId, "payment-1");
  assert.equal(model.subscriptions[1].status, "active");
  const freeSubscription = model.subscriptions.find(
    (subscription) =>
      subscription.userId === "user-1" && subscription.plan === "Free"
  );
  assert.ok(freeSubscription);
  assert.equal(freeSubscription.dailyDownloadLimit, PLAN_LIMITS.Free.daily);
  assert.equal(freeSubscription.monthlyDownloadLimit, PLAN_LIMITS.Free.monthly);
});

test("repeated expiry runs preserve history and do not duplicate Free subscriptions", async () => {
  const model = createSubscriptionModel([expiredPaidSubscription()]);
  const options = {
    subscriptionModel: model,
    now: new Date("2026-01-02T00:00:00.000Z"),
  };

  await expireSubscriptions(options);
  const secondRun = await expireSubscriptions(options);

  assert.equal(secondRun.expiredCount, 0);
  assert.equal(
    model.subscriptions.filter(
      (subscription) =>
        subscription.userId === "user-1" && subscription.status === "active"
    ).length,
    1
  );
  assert.equal(model.subscriptions[0].paymentId, "payment-1");
  assert.equal(model.subscriptions.length, 2);
});

test("concurrent expiry runs create only one active Free subscription", async () => {
  const model = createSubscriptionModel([expiredPaidSubscription()]);
  model.enableConcurrentLookupGate();
  const options = {
    subscriptionModel: model,
    now: new Date("2026-01-02T00:00:00.000Z"),
  };

  await Promise.all([
    expireSubscriptions(options),
    expireSubscriptions(options),
  ]);

  assert.equal(
    model.subscriptions.filter(
      (subscription) =>
        subscription.userId === "user-1" && subscription.status === "active"
    ).length,
    1
  );
  assert.equal(
    model.subscriptions.filter(
      (subscription) =>
        subscription.userId === "user-1" && subscription.plan === "Free"
    ).length,
    1
  );
});

test("activates a scheduled downgrade instead of creating Free access at expiry", async () => {
  const now = new Date("2026-01-01T00:00:00.000Z");
  const scheduled = {
    userId: "user-1",
    plan: "Silver",
    status: "scheduled",
    startDate: now,
    expiryDate: new Date("2026-04-01T00:00:00.000Z"),
    paymentId: "payment-2",
    cancelAtPeriodEnd: false,
  };
  const model = createSubscriptionModel([
    expiredPaidSubscription({ expiryDate: now }),
    scheduled,
  ]);

  await expireSubscriptions({ subscriptionModel: model, now });

  assert.equal(model.subscriptions[0].status, "expired");
  assert.equal(model.subscriptions[1].status, "active");
  assert.equal(
    model.subscriptions.filter(
      (subscription) =>
        subscription.userId === "user-1" && subscription.status === "active"
    ).length,
    1
  );
  assert.equal(
    model.subscriptions.some(
      (subscription) =>
        subscription.userId === "user-1" && subscription.plan === "Free"
    ),
    false
  );
});

test("activates multiple queued plans in order at their transition dates", async () => {
  const firstTransition = new Date("2026-01-01T00:00:00.000Z");
  const secondTransition = new Date("2026-04-01T00:00:00.000Z");
  const model = createSubscriptionModel([
    expiredPaidSubscription({ expiryDate: firstTransition }),
    {
      userId: "user-1",
      plan: "Silver",
      status: "scheduled",
      startDate: firstTransition,
      expiryDate: secondTransition,
      paymentId: "payment-2",
    },
    {
      userId: "user-1",
      plan: "Bronze",
      status: "scheduled",
      startDate: secondTransition,
      expiryDate: new Date("2026-05-01T00:00:00.000Z"),
      paymentId: "payment-3",
    },
  ]);

  await expireSubscriptions({ subscriptionModel: model, now: firstTransition });

  assert.equal(model.subscriptions[1].status, "active");
  assert.equal(model.subscriptions[2].status, "scheduled");

  await expireSubscriptions({ subscriptionModel: model, now: secondTransition });

  assert.equal(model.subscriptions[1].status, "expired");
  assert.equal(model.subscriptions[2].status, "active");
  assert.equal(
    model.subscriptions.filter(
      (subscription) =>
        subscription.userId === "user-1" && subscription.status === "active"
    ).length,
    1
  );
});

test("concurrent expiry runs activate only one scheduled subscription", async () => {
  const now = new Date("2026-01-01T00:00:00.000Z");
  const scheduled = {
    userId: "user-1",
    plan: "Silver",
    status: "scheduled",
    startDate: now,
    expiryDate: new Date("2026-04-01T00:00:00.000Z"),
    paymentId: "payment-2",
    cancelAtPeriodEnd: false,
  };
  const model = createSubscriptionModel([
    expiredPaidSubscription({ expiryDate: now }),
    scheduled,
  ]);
  model.enableConcurrentLookupGate();

  await Promise.all([
    expireSubscriptions({ subscriptionModel: model, now }),
    expireSubscriptions({ subscriptionModel: model, now }),
  ]);

  assert.equal(model.subscriptions[1].status, "active");
  assert.equal(
    model.subscriptions.filter(
      (subscription) =>
        subscription.userId === "user-1" && subscription.status === "active"
    ).length,
    1
  );
  assert.equal(
    model.subscriptions.some(
      (subscription) =>
        subscription.userId === "user-1" && subscription.plan === "Free"
    ),
    false
  );
});
