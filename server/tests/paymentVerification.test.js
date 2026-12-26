import assert from "node:assert/strict";
import test from "node:test";
import { claimPaymentVerification } from "../services/paymentVerification.js";

test("concurrent verification requests allow only one claim for a payment", async () => {
  const payment = {
    _id: "payment-1",
    paymentStatus: "pending",
    verificationStartedAt: null,
  };
  const paymentModel = {
    findOneAndUpdate(filter, update) {
      const eligibleStatuses = filter.$or[0].paymentStatus.$in;
      const isPending = eligibleStatuses.includes(payment.paymentStatus);
      const isStale =
        payment.paymentStatus === "verifying" &&
        (payment.verificationStartedAt === null ||
          payment.verificationStartedAt <=
            filter.$or[1].verificationStartedAt.$lte);
      if (
        payment._id !== filter._id ||
        (!isPending && !isStale)
      ) {
        return Promise.resolve(null);
      }

      Object.assign(payment, update.$set);
      return Promise.resolve(payment);
    },
  };

  const now = new Date("2026-12-25T00:00:00.000Z");
  const claims = await Promise.all([
    claimPaymentVerification({
      paymentModel,
      paymentId: payment._id,
      razorpayPaymentId: "razorpay-payment-1",
      razorpaySignature: "signature-1",
      now,
    }),
    claimPaymentVerification({
      paymentModel,
      paymentId: payment._id,
      razorpayPaymentId: "razorpay-payment-1",
      razorpaySignature: "signature-1",
      now,
    }),
  ]);

  assert.equal(claims.filter(Boolean).length, 1);
  assert.equal(payment.paymentStatus, "verifying");
  assert.equal(payment.verificationStartedAt, now);
});
