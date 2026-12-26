import assert from "node:assert/strict";
import test from "node:test";
import Subscription from "../Modals/Subscription.js";
import { cancelSubscription } from "../controllers/Subscription.js";

const withSubscriptionModel = async (subscriptions, runTest) => {
  const originalFindOneAndUpdate = Subscription.findOneAndUpdate;
  const originalFindOne = Subscription.findOne;

  Subscription.findOneAndUpdate = async (filter, update) => {
    const subscription = subscriptions.find(
      (candidate) =>
        candidate.userId === filter.userId &&
        candidate.status === filter.status &&
        filter.plan.$in.includes(candidate.plan) &&
        candidate.expiryDate > filter.expiryDate.$gt &&
        candidate.cancelAtPeriodEnd !== true
    );

    if (!subscription) return null;

    Object.assign(subscription, update.$set);
    return subscription;
  };
  Subscription.findOne = async (filter) =>
    subscriptions.find(
      (candidate) =>
        candidate.userId === filter.userId &&
        candidate.status === filter.status
    ) || null;

  try {
    await runTest();
  } finally {
    Subscription.findOneAndUpdate = originalFindOneAndUpdate;
    Subscription.findOne = originalFindOne;
  }
};

const makeSubscription = (overrides = {}) => ({
  userId: "user-1",
  plan: "Gold",
  status: "active",
  expiryDate: new Date(Date.now() + 24 * 60 * 60 * 1000),
  cancelAtPeriodEnd: false,
  cancelledAt: null,
  cancellationReason: null,
  ...overrides,
});

const sendCancellation = async (reason) => {
  const response = {
    statusCode: null,
    body: null,
    status(statusCode) {
      this.statusCode = statusCode;
      return this;
    },
    json(body) {
      this.body = body;
      return this;
    },
  };

  await cancelSubscription(
    { user: { _id: "user-1" }, body: { reason } },
    response
  );
  return response;
};

test("repeated cancellation returns the existing scheduled details", async () => {
  const subscription = makeSubscription();

  await withSubscriptionModel([subscription], async () => {
    const firstResponse = await sendCancellation("Changed my mind");
    const scheduledAt = subscription.cancelledAt;
    const secondResponse = await sendCancellation("Different reason");

    assert.equal(firstResponse.statusCode, 200);
    assert.equal(secondResponse.statusCode, 200);
    assert.equal(secondResponse.body.cancelAtPeriodEnd, true);
    assert.equal(secondResponse.body.expiryDate, subscription.expiryDate);
    assert.equal(secondResponse.body.cancelledAt, scheduledAt);
    assert.equal(secondResponse.body.cancellationReason, "Changed my mind");
    assert.equal(subscription.status, "active");
  });
});

test("concurrent cancellation requests preserve the first cancellation details", async () => {
  const subscription = makeSubscription();

  await withSubscriptionModel([subscription], async () => {
    const responses = await Promise.all([
      sendCancellation("First request"),
      sendCancellation("Concurrent request"),
    ]);

    assert.deepEqual(
      responses.map((response) => response.statusCode),
      [200, 200]
    );
    assert.equal(
      responses[0].body.cancelledAt.getTime(),
      responses[1].body.cancelledAt.getTime()
    );
    assert.equal(
      responses[0].body.cancellationReason,
      responses[1].body.cancellationReason
    );
    assert.ok(
      ["First request", "Concurrent request"].includes(
        subscription.cancellationReason
      )
    );
    assert.equal(subscription.status, "active");
    assert.ok(subscription.expiryDate > subscription.cancelledAt);
  });
});

test("expired subscriptions are not scheduled for cancellation", async () => {
  const subscription = makeSubscription({
    expiryDate: new Date(Date.now() - 1000),
  });

  await withSubscriptionModel([subscription], async () => {
    const response = await sendCancellation("Too late");

    assert.equal(response.statusCode, 400);
    assert.equal(subscription.cancelAtPeriodEnd, false);
    assert.equal(subscription.cancelledAt, null);
    assert.equal(subscription.cancellationReason, null);
  });
});
