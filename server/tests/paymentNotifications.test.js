import assert from "node:assert/strict";
import test from "node:test";
import { notifyPaymentOutcome } from "../services/paymentNotifications.js";
import { sendPaymentNotification } from "../services/email.js";

const createHarness = ({
  paymentStatus = "success",
  isVerified = true,
  subscription = {
    _id: "subscription-1",
    status: "active",
    startDate: new Date("2026-12-01T00:00:00.000Z"),
    expiryDate: new Date("2027-12-01T00:00:00.000Z"),
  },
} = {}) => {
  const payment = {
    _id: "payment-1",
    userId: "user-1",
    subscriptionId: subscription?._id || null,
    plan: "Gold",
    billingCycle: "yearly",
    amount: 3588,
    currency: "INR",
    paymentStatus,
    isVerified,
    razorpayPaymentId: "pay_test_123",
    paymentDate: new Date("2026-12-25T00:00:00.000Z"),
    invoiceNumber: "INV-payment-1",
  };
  const notifications = [];
  let nextNotificationId = 1;

  const matches = (notification, filter) =>
    Object.entries(filter).every(([field, value]) => {
      if (field === "_id" || field === "paymentId") {
        return String(notification[field]) === String(value);
      }
      return notification[field] === value;
    });

  return {
    payment,
    notifications,
    paymentModel: {
      async findById(paymentId) {
        return String(payment._id) === String(paymentId) ? payment : null;
      },
    },
    notificationModel: {
      async findOne(filter) {
        return notifications.find((notification) =>
          matches(notification, filter)
        ) || null;
      },
      async findOneAndUpdate(filter, update, options = {}) {
        let notification = notifications.find((candidate) =>
          matches(candidate, filter)
        );
        if (!notification && options.upsert) {
          notification = {
            ...update.$setOnInsert,
            _id: `notification-${nextNotificationId++}`,
          };
          notifications.push(notification);
        }
        if (!notification) return null;
        if (
          filter.status &&
          notification.status !== filter.status
        ) {
          return null;
        }
        Object.assign(notification, update.$set || {});
        return notification;
      },
      async updateOne(filter, update) {
        const notification = notifications.find((candidate) =>
          matches(candidate, filter)
        );
        if (!notification) return { matchedCount: 0, modifiedCount: 0 };
        Object.assign(notification, update.$set || {});
        return { matchedCount: 1, modifiedCount: 1 };
      },
    },
    subscriptionModel: {
      async findById(subscriptionId) {
        return subscription?._id === subscriptionId ? subscription : null;
      },
      async findOne() {
        return subscription;
      },
    },
    userModel: {
      async findById(userId) {
        return userId === "user-1" ? { email: "user@example.test" } : null;
      },
    },
  };
};

const notify = (harness, type, sendEmail) =>
  notifyPaymentOutcome({
    paymentId: harness.payment._id,
    type,
    paymentModel: harness.paymentModel,
    notificationModel: harness.notificationModel,
    subscriptionModel: harness.subscriptionModel,
    userModel: harness.userModel,
    sendEmail,
  });

test("success notification follows verified payment finalization and includes invoice details", async () => {
  const harness = createHarness({ isVerified: false });
  const sentEmails = [];
  const sendEmail = async (email, details) => {
    sentEmails.push({ email, details });
  };

  await notify(harness, "success", sendEmail);
  assert.equal(sentEmails.length, 0);
  assert.equal(harness.notifications.length, 0);

  harness.payment.paymentStatus = "success";
  harness.payment.isVerified = true;
  await notify(harness, "success", sendEmail);

  assert.equal(sentEmails.length, 1);
  assert.equal(sentEmails[0].email, "user@example.test");
  assert.equal(sentEmails[0].details.plan, "Gold");
  assert.equal(sentEmails[0].details.billingCycle, "yearly");
  assert.equal(sentEmails[0].details.amount, 3588);
  assert.equal(sentEmails[0].details.currency, "INR");
  assert.equal(sentEmails[0].details.transactionId, "pay_test_123");
  assert.equal(sentEmails[0].details.invoiceNumber, "INV-payment-1");
  assert.equal(
    harness.notifications[0].status,
    "sent"
  );
});

test("failed payment sends one failure notification", async () => {
  const harness = createHarness({ paymentStatus: "failed", isVerified: false });
  const sentEmails = [];

  await notify(harness, "failed", async (_email, details) => {
    sentEmails.push(details);
  });

  assert.equal(sentEmails.length, 1);
  assert.equal(sentEmails[0].type, "failed");
  assert.equal(harness.notifications[0].status, "sent");
});

test("cancelled payment sends one cancellation notification", async () => {
  const harness = createHarness({
    paymentStatus: "cancelled",
    isVerified: false,
    subscription: null,
  });
  const sentEmails = [];

  await notify(harness, "cancelled", async (_email, details) => {
    sentEmails.push(details);
  });

  assert.equal(sentEmails.length, 1);
  assert.equal(sentEmails[0].type, "cancelled");
  assert.equal(harness.notifications[0].status, "sent");
});

test("concurrent and repeated notifications send only one email", async () => {
  const harness = createHarness();
  let sendCount = 0;
  let releaseDelivery;
  const deliveryGate = new Promise((resolve) => {
    releaseDelivery = resolve;
  });
  const sendEmail = async () => {
    sendCount += 1;
    await deliveryGate;
  };

  const deliveries = Promise.all(
    Array.from({ length: 5 }, () => notify(harness, "success", sendEmail))
  );
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(sendCount, 1);
  releaseDelivery();
  await deliveries;
  await notify(harness, "success", sendEmail);

  assert.equal(sendCount, 1);
  assert.equal(harness.notifications.length, 1);
  assert.equal(harness.notifications[0].status, "sent");
});

test("email delivery failure does not alter a successful payment", async () => {
  const harness = createHarness();
  const originalConsoleError = console.error;
  let attempts = 0;
  console.error = () => {};
  try {
    const sendEmail = async () => {
      attempts += 1;
      throw new Error("Mock SMTP failure");
    };

    await notify(harness, "success", sendEmail);
    await notify(harness, "success", sendEmail);
  } finally {
    console.error = originalConsoleError;
  }

  assert.equal(attempts, 1);
  assert.equal(harness.payment.paymentStatus, "success");
  assert.equal(harness.payment.isVerified, true);
  assert.equal(harness.notifications[0].status, "failed");
  assert.equal(harness.notifications[0].failureCode, "DELIVERY_FAILED");
});

test("payment email uses the injected transport and includes confirmation fields", async () => {
  const originalFrom = process.env.SMTP_FROM;
  process.env.SMTP_FROM = "billing@example.test";
  const messages = [];
  try {
    await sendPaymentNotification(
      "user@example.test",
      {
        type: "success",
        plan: "Gold",
        billingCycle: "yearly",
        amount: 3588,
        currency: "INR",
        transactionId: "pay_test_123",
        paymentDate: new Date("2026-12-25T00:00:00.000Z"),
        invoiceNumber: "INV-payment-1",
        subscriptionStatus: "active",
        subscriptionExpiry: new Date("2027-12-25T00:00:00.000Z"),
      },
      {
        transport: {
          async sendMail(message) {
            messages.push(message);
          },
        },
      }
    );
  } finally {
    if (originalFrom === undefined) delete process.env.SMTP_FROM;
    else process.env.SMTP_FROM = originalFrom;
  }

  assert.equal(messages.length, 1);
  assert.equal(messages[0].to, "user@example.test");
  assert.equal(messages[0].subject, "Your YourTube subscription payment is confirmed");
  for (const value of [
    "Gold",
    "yearly",
    "INR 3588",
    "pay_test_123",
    "Payment date:",
    "Subscription expiry:",
    "INV-payment-1",
  ]) {
    assert.ok(messages[0].text.includes(value), `Email is missing ${value}.`);
  }
  assert.equal(messages[0].text.includes("SMTP_PASS"), false);
});

test("scheduled downgrade confirmation identifies its future start", async () => {
  const messages = [];
  await sendPaymentNotification(
    "user@example.test",
    {
      type: "success",
      plan: "Silver",
      billingCycle: "quarterly",
      amount: 597,
      currency: "INR",
      transactionId: "pay_test_scheduled",
      paymentDate: new Date("2026-12-25T00:00:00.000Z"),
      subscriptionStatus: "scheduled",
      subscriptionStartDate: new Date("2027-03-25T00:00:00.000Z"),
      subscriptionExpiry: new Date("2027-06-25T00:00:00.000Z"),
    },
    {
      transport: {
        async sendMail(message) {
          messages.push(message);
        },
      },
    }
  );

  assert.equal(messages.length, 1);
  assert.match(messages[0].text, /Subscription status: Scheduled to start/);
  assert.doesNotMatch(messages[0].text, /Subscription status: Active/);
});
