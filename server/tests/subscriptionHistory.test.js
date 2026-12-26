import assert from "node:assert/strict";
import test from "node:test";
import Subscription from "../Modals/Subscription.js";
import { getSubscriptionHistory } from "../controllers/Subscription.js";
import verifyFirebaseToken from "../middleware/verifyFirebaseToken.js";
import routes from "../routes/Subscription.js";

const withSubscriptionModel = async (subscriptions, runTest) => {
  const originalFind = Subscription.find;
  const originalCountDocuments = Subscription.countDocuments;
  let requestedFilter;

  Subscription.find = (filter) => {
    requestedFilter = filter;
    let skip = 0;
    let limit = subscriptions.length;
    const query = {
      select() {
        return this;
      },
      sort() {
        return this;
      },
      skip(value) {
        skip = value;
        return this;
      },
      limit(value) {
        limit = value;
        return this;
      },
      populate() {
        return this;
      },
      async lean() {
        return subscriptions
          .filter((subscription) => subscription.userId === filter.userId)
          .sort(
            (left, right) =>
              right.startDate.getTime() - left.startDate.getTime()
          )
          .slice(skip, skip + limit);
      },
    };
    return query;
  };
  Subscription.countDocuments = async (filter) =>
    subscriptions.filter(
      (subscription) => subscription.userId === filter.userId
    ).length;

  try {
    await runTest(() => requestedFilter);
  } finally {
    Subscription.find = originalFind;
    Subscription.countDocuments = originalCountDocuments;
  }
};

const makeResponse = () => ({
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
});

const fetchHistory = async (query = {}) => {
  const response = makeResponse();
  await getSubscriptionHistory(
    { user: { _id: "user-1" }, query },
    response
  );
  return response;
};

test("subscription history route requires the authenticated-user middleware", () => {
  const authMiddlewareIndex = routes.stack.findIndex(
    (layer) => layer.handle === verifyFirebaseToken
  );
  const historyRouteIndex = routes.stack.findIndex(
    (layer) => layer.route?.path === "/history"
  );

  assert.notEqual(authMiddlewareIndex, -1);
  assert.notEqual(historyRouteIndex, -1);
  assert.ok(authMiddlewareIndex < historyRouteIndex);
});

test("subscription history returns only the user's records and includes billing and cancellation details", async () => {
  const subscriptions = [
    {
      _id: "active-subscription",
      userId: "user-1",
      plan: "Gold",
      startDate: new Date("2026-03-01T00:00:00.000Z"),
      expiryDate: new Date("2027-03-01T00:00:00.000Z"),
      status: "active",
      cancelAtPeriodEnd: true,
      cancelledAt: new Date("2026-12-01T00:00:00.000Z"),
      cancellationReason: "Moving to another plan",
      paymentId: { billingCycle: "yearly" },
    },
    {
      _id: "expired-subscription",
      userId: "user-1",
      plan: "Silver",
      startDate: new Date("2025-03-01T00:00:00.000Z"),
      expiryDate: new Date("2026-03-01T00:00:00.000Z"),
      status: "expired",
      cancelAtPeriodEnd: false,
      paymentId: { billingCycle: "yearly" },
    },
    {
      _id: "another-users-subscription",
      userId: "user-2",
      plan: "Bronze",
      startDate: new Date("2026-05-01T00:00:00.000Z"),
      expiryDate: new Date("2026-06-01T00:00:00.000Z"),
      status: "expired",
    },
  ];

  await withSubscriptionModel(subscriptions, async (getRequestedFilter) => {
    const firstPage = await fetchHistory({
      page: "1",
      limit: "1",
      userId: "user-2",
    });
    const firstPageFilter = getRequestedFilter();

    assert.equal(firstPage.statusCode, 200);
    assert.equal(firstPageFilter.userId, "user-1");
    assert.equal(firstPage.body.subscriptions.length, 1);
    assert.equal(firstPage.body.subscriptions[0]._id, "active-subscription");
    assert.equal(
      firstPage.body.subscriptions[0].startDate.toISOString(),
      "2026-03-01T00:00:00.000Z"
    );
    assert.equal(
      firstPage.body.subscriptions[0].expiryDate.toISOString(),
      "2027-03-01T00:00:00.000Z"
    );
    assert.equal(firstPage.body.subscriptions[0].billingCycle, "yearly");
    assert.equal(firstPage.body.subscriptions[0].status, "active");
    assert.equal(firstPage.body.subscriptions[0].cancelAtPeriodEnd, true);
    assert.equal(
      firstPage.body.subscriptions[0].cancelledAt.toISOString(),
      "2026-12-01T00:00:00.000Z"
    );
    assert.equal(
      firstPage.body.subscriptions[0].cancellationReason,
      "Moving to another plan"
    );
    assert.equal(firstPage.body.pagination.total, 2);
    assert.equal(firstPage.body.pagination.totalPages, 2);

    const secondPage = await fetchHistory({ page: "2", limit: "1" });
    assert.equal(secondPage.statusCode, 200);
    assert.equal(secondPage.body.subscriptions[0]._id, "expired-subscription");
    assert.equal(secondPage.body.subscriptions[0].status, "expired");
    assert.ok(
      [...firstPage.body.subscriptions, ...secondPage.body.subscriptions].every(
        (subscription) => subscription._id !== "another-users-subscription"
      )
    );
  });
});

test("subscription history rejects invalid pagination", async () => {
  const response = await fetchHistory({ page: "0" });

  assert.equal(response.statusCode, 400);
  assert.equal(response.body.success, false);
});
