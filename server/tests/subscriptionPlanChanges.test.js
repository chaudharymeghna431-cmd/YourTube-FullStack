import assert from "node:assert/strict";
import test from "node:test";
import { createPaidSubscriptionFromPayment } from "../services/subscriptionPlanChanges.js";

const createModels = ({ subscriptions = [], payments = [] } = {}) => {
  const records = subscriptions.map((subscription) => ({ ...subscription }));
  const paymentRecords = payments.map((payment) => ({ ...payment }));
  let nextId = 1;

  const matches = (record, filter) => {
    if (filter._id && record._id !== filter._id) return false;
    if (filter.userId && record.userId !== filter.userId) return false;
    if (filter.paymentId && record.paymentId !== filter.paymentId) return false;
    if (
      filter.status &&
      (typeof filter.status === "string"
        ? record.status !== filter.status
        : !filter.status.$in.includes(record.status))
    ) {
      return false;
    }
    if (
      filter.startDate?.$lte &&
      record.startDate > filter.startDate.$lte
    ) {
      return false;
    }
    return true;
  };

  const query = (getRecords) => {
    let sortOrder = null;
    const result = {
      sort(order) {
        sortOrder = order;
        return this;
      },
      session() {
        return this;
      },
      then(resolve, reject) {
        let matching = getRecords();
        if (sortOrder) {
          const [field, direction] = Object.entries(sortOrder)[0];
          matching = matching.sort(
            (left, right) =>
              direction * (left[field].getTime() - right[field].getTime())
          );
        }
        return Promise.resolve(matching).then(resolve, reject);
      },
    };
    return result;
  };

  return {
    subscriptions: records,
    subscriptionModel: {
      findOne: async (filter) =>
        records.find((record) => matches(record, filter)) || null,
      find: (filter) =>
        query(() => records.filter((record) => matches(record, filter))),
      async updateOne(filter, update) {
        const record = records.find((candidate) => matches(candidate, filter));
        if (!record) return { matchedCount: 0, modifiedCount: 0 };
        Object.assign(record, update.$set || {});
        for (const [field, increment] of Object.entries(update.$inc || {})) {
          record[field] = (record[field] || 0) + increment;
        }
        return { matchedCount: 1, modifiedCount: 1 };
      },
      async updateMany(filter, update) {
        const matching = records.filter((record) => matches(record, filter));
        matching.forEach((record) => Object.assign(record, update.$set || {}));
        return { matchedCount: matching.length, modifiedCount: matching.length };
      },
      async findOneAndUpdate(filter, update) {
        const record = records.find((candidate) => matches(candidate, filter));
        if (!record) return null;
        Object.assign(record, update.$set || {});
        return record;
      },
      async create(documents) {
        const created = documents.map((document) => ({
          ...document,
          _id: `subscription-${nextId++}`,
        }));
        for (const subscription of created) {
          if (
            subscription.status === "active" &&
            records.some(
              (record) =>
                record.userId === subscription.userId &&
                record.status === "active"
            )
          ) {
            const error = new Error("Duplicate active subscription");
            error.code = 11000;
            throw error;
          }
        }
        records.push(...created);
        return created;
      },
    },
    paymentModel: {
      find: (filter) =>
        query(() =>
          paymentRecords.filter((payment) =>
            filter._id.$in.includes(payment._id)
          )
        ),
    },
  };
};

const activeGold = (expiryDate) => ({
  _id: "active-gold",
  userId: "user-1",
  plan: "Gold",
  status: "active",
  startDate: new Date("2026-01-31T00:00:00.000Z"),
  expiryDate,
  paymentId: "original-payment",
  cancelAtPeriodEnd: false,
  planChangeVersion: 0,
});

const applyPayment = (models, payment, now) =>
  createPaidSubscriptionFromPayment({
    userId: "user-1",
    payment,
    now,
    ...models,
  });

test("early renewal extends the current expiry without shortening validity", async () => {
  const existingExpiry = new Date("2027-01-31T00:00:00.000Z");
  const models = createModels({
    subscriptions: [activeGold(existingExpiry)],
  });
  const now = new Date("2026-12-25T00:00:00.000Z");
  const payment = {
    _id: "renewal-payment",
    plan: "Gold",
    billingCycle: "monthly",
  };

  const renewal = await applyPayment(models, payment, now);

  assert.equal(renewal.status, "active");
  assert.equal(renewal.startDate, now);
  assert.equal(renewal.expiryDate.toISOString(), "2027-02-28T00:00:00.000Z");
  assert.equal(models.subscriptions[0].status, "expired");
  assert.equal(
    models.subscriptions.filter(
      (subscription) => subscription.status === "active"
    ).length,
    1
  );
});

test("a paid downgrade stays scheduled until the current plan expires", async () => {
  const currentExpiry = new Date("2027-03-31T00:00:00.000Z");
  const models = createModels({
    subscriptions: [activeGold(currentExpiry)],
  });
  const scheduledPayment = {
    _id: "downgrade-payment",
    plan: "Silver",
    billingCycle: "quarterly",
  };

  const scheduled = await applyPayment(
    models,
    scheduledPayment,
    new Date("2026-12-25T00:00:00.000Z")
  );
  const repeated = await applyPayment(
    models,
    scheduledPayment,
    new Date("2026-12-25T00:00:01.000Z")
  );

  assert.equal(scheduled.status, "scheduled");
  assert.equal(scheduled.plan, "Silver");
  assert.equal(scheduled.startDate, currentExpiry);
  assert.equal(scheduled.expiryDate.toISOString(), "2027-06-30T00:00:00.000Z");
  assert.equal(models.subscriptions[0].status, "active");
  assert.equal(models.subscriptions[0].expiryDate, currentExpiry);
  assert.equal(repeated._id, scheduled._id);
  assert.equal(models.subscriptions.length, 2);
  assert.equal(
    models.subscriptions.filter(
      (subscription) => subscription.status === "active"
    ).length,
    1
  );
});

test("multiple paid downgrades queue after the latest scheduled expiry", async () => {
  const currentExpiry = new Date("2027-03-31T00:00:00.000Z");
  const models = createModels({
    subscriptions: [activeGold(currentExpiry)],
  });

  const silver = await applyPayment(
    models,
    { _id: "silver-payment", plan: "Silver", billingCycle: "quarterly" },
    new Date("2026-12-25T00:00:00.000Z")
  );
  const bronze = await applyPayment(
    models,
    { _id: "bronze-payment", plan: "Bronze", billingCycle: "monthly" },
    new Date("2026-12-25T00:00:01.000Z")
  );
  const bronzeRenewal = await applyPayment(
    models,
    { _id: "bronze-renewal-payment", plan: "Bronze", billingCycle: "quarterly" },
    new Date("2026-12-25T00:00:02.000Z")
  );

  assert.equal(silver.status, "scheduled");
  assert.equal(silver.startDate.toISOString(), "2027-03-31T00:00:00.000Z");
  assert.equal(silver.expiryDate.toISOString(), "2027-06-30T00:00:00.000Z");
  assert.equal(bronze.status, "scheduled");
  assert.equal(bronze.startDate.toISOString(), silver.expiryDate.toISOString());
  assert.equal(bronze.expiryDate.toISOString(), "2027-07-30T00:00:00.000Z");
  assert.equal(bronzeRenewal.status, "scheduled");
  assert.equal(bronzeRenewal.startDate.toISOString(), bronze.expiryDate.toISOString());
  assert.equal(bronzeRenewal.expiryDate.toISOString(), "2027-10-30T00:00:00.000Z");
  assert.equal(models.subscriptions[0].status, "active");
  assert.equal(models.subscriptions[0].plan, "Gold");
  assert.equal(
    models.subscriptions.filter(
      (subscription) => subscription.status === "active"
    ).length,
    1
  );
});

test("early renewal shifts any scheduled downgrade to the renewed expiry", async () => {
  const currentExpiry = new Date("2027-03-31T00:00:00.000Z");
  const scheduledPayment = {
    _id: "downgrade-payment",
    plan: "Bronze",
    billingCycle: "monthly",
  };
  const models = createModels({
    subscriptions: [
      activeGold(currentExpiry),
      {
        _id: "scheduled-bronze",
        userId: "user-1",
        plan: "Bronze",
        status: "scheduled",
        startDate: currentExpiry,
        expiryDate: new Date("2027-04-30T00:00:00.000Z"),
        paymentId: scheduledPayment._id,
      },
    ],
    payments: [scheduledPayment],
  });

  await applyPayment(
    models,
    { _id: "renewal-payment", plan: "Gold", billingCycle: "monthly" },
    new Date("2026-12-25T00:00:00.000Z")
  );

  const rebased = models.subscriptions.find(
    (subscription) => subscription._id === "scheduled-bronze"
  );
  assert.equal(rebased.startDate.toISOString(), "2027-04-30T00:00:00.000Z");
  assert.equal(rebased.expiryDate.toISOString(), "2027-05-30T00:00:00.000Z");
});
