import crypto from "crypto";
import mongoose from "mongoose";
import Razorpay from "razorpay";
import Payment from "../Modals/Payment.js";
import Subscription, { PLAN_LIMITS } from "../Modals/Subscription.js";
import PDFDocument from "pdfkit";
import { createPaidSubscriptionFromPayment } from "../services/subscriptionPlanChanges.js";
import { claimPaymentVerification } from "../services/paymentVerification.js";
import { notifyPaymentOutcome } from "../services/paymentNotifications.js";

const PLAN_PRICES = {
  Bronze: 99,
  Silver: 199,
  Gold: 299,
};

const BILLING_CYCLES = {
  monthly: 1,
  quarterly: 3,
  yearly: 12,
};

const ORDER_CREATION_UNCERTAIN_REASON =
  "Razorpay order creation outcome is uncertain.";
const ORDER_CREATION_STALE_AFTER_MS = 2 * 60 * 1000;

const getRazorpay = () => {
  const keyId = process.env.RAZORPAY_KEY_ID;
  const keySecret = process.env.RAZORPAY_KEY_SECRET;

  if (!keyId || !keySecret) {
    const error = new Error("Razorpay credentials are not configured.");
    error.status = 503;
    throw error;
  }
  if (!keyId.startsWith("rzp_test_")) {
    const error = new Error("Razorpay is restricted to Test Mode.");
    error.status = 503;
    throw error;
  }

  return {
    client: new Razorpay({ key_id: keyId, key_secret: keySecret }),
    keyId,
    keySecret,
  };
};

const formatOrder = (payment) => ({
  id: payment.razorpayOrderId,
  amount: payment.amount * 100,
  currency: payment.currency,
});

const respondToUnresolvedOrder = async (payment, res) => {
  const createdAt = payment.createdAt
    ? new Date(payment.createdAt).getTime()
    : Number.NaN;
  const isStale =
    Number.isFinite(createdAt) &&
    Date.now() - createdAt >= ORDER_CREATION_STALE_AFTER_MS;
  const uncertain =
    payment.failureReason === ORDER_CREATION_UNCERTAIN_REASON ||
    payment.paymentStatus !== "pending" ||
    isStale;

  if (uncertain && payment.paymentStatus === "pending") {
    await Payment.updateOne(
      {
        _id: payment._id,
        paymentStatus: "pending",
        razorpayOrderId: { $exists: false },
      },
      { $set: { failureReason: ORDER_CREATION_UNCERTAIN_REASON } }
    );
  }

  return res.status(409).json(
    uncertain
      ? {
          success: false,
          code: "ORDER_CREATION_UNCERTAIN",
          message:
            "The Razorpay order outcome could not be confirmed. Do not start another checkout; contact support for reconciliation.",
        }
      : {
          success: false,
          code: "ORDER_CREATION_IN_PROGRESS",
          message:
            "This checkout order is still being prepared. Retry using the same checkout request.",
        }
  );
};

const isValidOrderId = (value) =>
  typeof value === "string" && /^order_[A-Za-z0-9]+$/.test(value);

const signaturesMatch = (expected, received) => {
  if (
    typeof expected !== "string" ||
    typeof received !== "string" ||
    !/^[a-f0-9]{64}$/i.test(expected) ||
    !/^[a-f0-9]{64}$/i.test(received)
  ) {
    return false;
  }
  const expectedBuffer = Buffer.from(expected, "hex");
  const receivedBuffer = Buffer.from(received, "hex");
  return (
    expectedBuffer.length === receivedBuffer.length &&
    crypto.timingSafeEqual(expectedBuffer, receivedBuffer)
  );
};

const verifiedPaymentResponse = async (res, payment, message) => {
  const subscription = payment.subscriptionId
    ? await Subscription.findById(payment.subscriptionId)
    : await Subscription.findOne({ paymentId: payment._id });

  if (!subscription) {
    return res.status(409).json({
      success: false,
      message: "Payment verification is still being finalized. Please retry.",
    });
  }
  await notifyPaymentOutcome({
    paymentId: payment._id,
    type: "success",
  });
  return res.status(200).json({ success: true, message, subscription });
};

const markVerificationFailed = async (payment, priorStatus) => {
  await Payment.updateOne(
    { _id: payment._id, paymentStatus: "verifying" },
    {
      $set: {
        paymentStatus: priorStatus,
        verificationStartedAt: null,
      },
      $unset: {
        razorpayPaymentId: "",
        razorpaySignature: "",
      },
    }
  );
};

// CREATE TEST-MODE RAZORPAY ORDER
export const createPaymentOrder = async (req, res) => {
  let pendingPayment;
  let orderCreationAttempted = false;
  let razorpayOrder;
  let razorpayKeyId;
  try {
    const { plan, billingCycle = "monthly" } = req.body || {};
    const clientRequestId = req.get("Idempotency-Key");

    if (
      typeof plan !== "string" ||
      !Object.prototype.hasOwnProperty.call(PLAN_PRICES, plan)
    ) {
      return res.status(400).json({
        success: false,
        message: "Invalid paid subscription plan",
      });
    }

    if (
      typeof billingCycle !== "string" ||
      !Object.prototype.hasOwnProperty.call(BILLING_CYCLES, billingCycle)
    ) {
      return res.status(400).json({
        success: false,
        message: "Invalid billing cycle",
      });
    }
    if (
      typeof clientRequestId !== "string" ||
      !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
        clientRequestId
      )
    ) {
      return res.status(400).json({
        success: false,
        message: "A valid checkout request ID is required.",
      });
    }

    const amount = PLAN_PRICES[plan] * BILLING_CYCLES[billingCycle];
    const { client: razorpay, keyId } = getRazorpay();
    razorpayKeyId = keyId;
    let payment = await Payment.findOne({
      userId: req.user._id,
      clientRequestId,
    });

    if (payment) {
      if (payment.plan !== plan || payment.billingCycle !== billingCycle) {
        return res.status(409).json({
          success: false,
          message: "This checkout request ID was already used for a different plan.",
        });
      }
      if (
        payment.razorpayOrderId &&
        payment.paymentStatus !== "success" &&
        payment.paymentStatus !== "verifying"
      ) {
        return res.status(200).json({
          success: true,
          order: formatOrder(payment),
          keyId,
          plan: payment.plan,
          billingCycle: payment.billingCycle,
        });
      }
      if (payment.paymentStatus === "success") {
        return res.status(409).json({
          success: false,
          code: "CHECKOUT_ALREADY_COMPLETED",
          message: "This checkout request has already been completed.",
        });
      }
      if (!payment.razorpayOrderId) {
        return respondToUnresolvedOrder(payment, res);
      }
      return res.status(409).json({
        success: false,
        code: "ORDER_CREATION_IN_PROGRESS",
        message: "This checkout request is already being prepared. Retry shortly.",
      });
    }

    try {
      pendingPayment = await Payment.create({
        userId: req.user._id,
        clientRequestId,
        plan,
        billingCycle,
        amount,
        currency: "INR",
        paymentStatus: "pending",
      });
    } catch (error) {
      if (error.code !== 11000) throw error;
      payment = await Payment.findOne({ userId: req.user._id, clientRequestId });
      if (payment && (payment.plan !== plan || payment.billingCycle !== billingCycle)) {
        return res.status(409).json({
          success: false,
          message: "This checkout request ID was already used for a different plan.",
        });
      }
      if (
        payment?.razorpayOrderId &&
        payment.paymentStatus !== "success" &&
        payment.paymentStatus !== "verifying"
      ) {
        return res.status(200).json({
          success: true,
          order: formatOrder(payment),
          keyId,
          plan: payment.plan,
          billingCycle: payment.billingCycle,
        });
      }
      if (payment?.paymentStatus === "success") {
        return res.status(409).json({
          success: false,
          code: "CHECKOUT_ALREADY_COMPLETED",
          message: "This checkout request has already been completed.",
        });
      }
      if (payment && !payment.razorpayOrderId) {
        return respondToUnresolvedOrder(payment, res);
      }
      return res.status(409).json({
        success: false,
        code: "ORDER_CREATION_IN_PROGRESS",
        message: "This checkout request is already being prepared. Retry shortly.",
      });
    }

    orderCreationAttempted = true;
    const order = await razorpay.orders.create({
      amount: amount * 100,
      currency: "INR",
      receipt: `sub_${pendingPayment._id}`,
      notes: {
        userId: String(req.user._id),
        plan,
        billingCycle,
      },
    });
    razorpayOrder = order;
    pendingPayment.razorpayOrderId = order.id;
    pendingPayment.failureReason = null;
    await pendingPayment.save();

    return res.status(201).json({
      success: true,
      message: "Payment order created successfully",
      order: formatOrder(pendingPayment),
      keyId,
      plan,
      billingCycle,
    });
  } catch (error) {
    if (pendingPayment && orderCreationAttempted) {
      try {
        let latestPayment = await Payment.findById(pendingPayment._id);
        if (!latestPayment?.razorpayOrderId && razorpayOrder?.id) {
          await Payment.updateOne(
            {
              _id: pendingPayment._id,
              paymentStatus: "pending",
              razorpayOrderId: { $exists: false },
            },
            {
              $set: {
                razorpayOrderId: razorpayOrder.id,
                failureReason: null,
              },
            }
          );
          latestPayment = await Payment.findById(pendingPayment._id);
        }
        if (latestPayment?.razorpayOrderId) {
          return res.status(200).json({
            success: true,
            order: formatOrder(latestPayment),
            keyId: razorpayKeyId,
            plan: latestPayment.plan,
            billingCycle: latestPayment.billingCycle,
          });
        }
        await Payment.updateOne(
          {
            _id: pendingPayment._id,
            paymentStatus: "pending",
            razorpayOrderId: { $exists: false },
          },
          { $set: { failureReason: ORDER_CREATION_UNCERTAIN_REASON } }
        );
      } catch (recoveryError) {
        console.error(
          "Unable to record checkout order outcome:",
          recoveryError.code || recoveryError.name || "UNKNOWN"
        );
      }
      return res.status(409).json({
        success: false,
        code: "ORDER_CREATION_UNCERTAIN",
        message:
          "The Razorpay order outcome could not be confirmed. Do not start another checkout; contact support for reconciliation.",
      });
    }

    if (pendingPayment) {
      try {
        await Payment.updateOne(
          { _id: pendingPayment._id, paymentStatus: "pending" },
          {
            $set: {
              paymentStatus: "failed",
              failureReason: "Unable to prepare checkout order.",
            },
          }
        );
      } catch (statusError) {
        console.error(
          "Unable to update failed checkout order:",
          statusError.code || "UNKNOWN"
        );
      }
    }
    console.error("Create payment order failed:", error.status || error.code || "UNKNOWN");

    return res.status(error.status || 500).json({
      success: false,
      message: error.status ? error.message : "Unable to create payment order.",
    });
  }
};

export const updateCheckoutStatus = async (req, res) => {
  const { orderId, status } = req.body || {};
  if (!isValidOrderId(orderId) || !["failed", "cancelled"].includes(status)) {
    return res.status(400).json({
      success: false,
      message: "A valid order ID and checkout status are required.",
    });
  }
  try {
    const payment = await Payment.findOne({
      razorpayOrderId: orderId,
      userId: req.user._id,
    });
    if (!payment) {
      return res.status(404).json({ success: false, message: "Payment order not found." });
    }
    if (payment.paymentStatus === "success" && payment.isVerified) {
      await notifyPaymentOutcome({
        paymentId: payment._id,
        type: "success",
      });
      return res.status(200).json({
        success: true,
        paymentStatus: "success",
      });
    }
    if (payment.paymentStatus === "verifying") {
      return res.status(409).json({
        success: false,
        message: "Payment verification is in progress.",
      });
    }
    if (payment.paymentStatus === "failed" || payment.paymentStatus === "cancelled") {
      await notifyPaymentOutcome({
        paymentId: payment._id,
        type: payment.paymentStatus,
      });
      return res.status(200).json({
        success: true,
        paymentStatus: payment.paymentStatus,
      });
    }
    const updated = await Payment.findOneAndUpdate(
      { _id: payment._id, paymentStatus: "pending" },
      {
        $set: {
          paymentStatus: status,
          failureReason:
            status === "cancelled"
              ? "Checkout dismissed by user."
              : "Checkout failed.",
        },
      },
      { new: true }
    );
    if (updated) {
      await notifyPaymentOutcome({
        paymentId: updated._id,
        type: status,
      });
      return res.status(200).json({ success: true, paymentStatus: status });
    }

    const latest = await Payment.findById(payment._id);
    if (latest?.paymentStatus === "success" && latest.isVerified) {
      await notifyPaymentOutcome({
        paymentId: latest._id,
        type: "success",
      });
      return res.status(200).json({ success: true, paymentStatus: "success" });
    }
    if (latest?.paymentStatus === "failed" || latest?.paymentStatus === "cancelled") {
      await notifyPaymentOutcome({
        paymentId: latest._id,
        type: latest.paymentStatus,
      });
      return res.status(200).json({
        success: true,
        paymentStatus: latest.paymentStatus,
      });
    }
    return res.status(409).json({
      success: false,
      message: "Payment verification is in progress.",
    });
  } catch (error) {
    console.error("Checkout status update failed:", error.code || "UNKNOWN");
    return res.status(500).json({
      success: false,
      message: "Unable to update checkout status.",
    });
  }
};

// Verify the signature and the captured payment with Razorpay before activation.
export const verifyPayment = async (req, res) => {
  let payment;
  let previousStatus;
  try {
    const {
      razorpay_order_id,
      razorpay_payment_id,
      razorpay_signature,
    } = req.body || {};

    if (
      !isValidOrderId(razorpay_order_id) ||
      typeof razorpay_payment_id !== "string" ||
      !/^pay_[A-Za-z0-9]+$/.test(razorpay_payment_id) ||
      typeof razorpay_signature !== "string" ||
      !/^[a-f0-9]{64}$/i.test(razorpay_signature)
    ) {
      return res.status(400).json({
        success: false,
        message: "Payment details are incomplete",
      });
    }

    payment = await Payment.findOne({
      razorpayOrderId: razorpay_order_id,
      userId: req.user._id,
    }).select("+razorpaySignature");

    if (!payment) {
      return res.status(404).json({
        success: false,
        message: "Payment order not found",
      });
    }

    if (payment.paymentStatus === "success" && payment.isVerified) {
      if (
        payment.razorpayPaymentId !== razorpay_payment_id ||
        !signaturesMatch(payment.razorpaySignature, razorpay_signature)
      ) {
        return res.status(400).json({
          success: false,
          message: "Payment details do not match the verified transaction.",
        });
      }
      return verifiedPaymentResponse(res, payment, "Payment already verified.");
    }

    const { client: razorpay, keySecret } = getRazorpay();
    const expectedSignature = crypto
      .createHmac("sha256", keySecret)
      .update(`${razorpay_order_id}|${razorpay_payment_id}`)
      .digest("hex");

    if (!signaturesMatch(expectedSignature, razorpay_signature)) {
      return res.status(400).json({
        success: false,
        message: "Payment signature verification failed.",
      });
    }

    const razorpayPayment = await razorpay.payments.fetch(razorpay_payment_id);

    if (
      razorpayPayment.order_id !== razorpay_order_id ||
      razorpayPayment.amount !== payment.amount * 100 ||
      razorpayPayment.currency !== payment.currency
    ) {
      return res.status(400).json({
        success: false,
        message: "Payment details do not match the stored order.",
      });
    }
    if (razorpayPayment.status !== "captured") {
      if (razorpayPayment.status === "failed") {
        await Payment.updateOne(
          {
            _id: payment._id,
            paymentStatus: { $in: ["pending", "failed", "cancelled"] },
          },
          {
            $set: {
              paymentStatus: "failed",
              failureReason: "Razorpay reports that payment failed.",
            },
          }
        );
        await notifyPaymentOutcome({
          paymentId: payment._id,
          type: "failed",
        });
      }
      return res.status(409).json({
        success: false,
        message: "Payment has not been captured by Razorpay.",
      });
    }

    const alreadyUsed = await Payment.findOne({
      razorpayPaymentId: razorpay_payment_id,
      _id: { $ne: payment._id },
    });
    if (alreadyUsed) {
      return res.status(409).json({
        success: false,
        message: "This payment has already been used.",
      });
    }

    const durationMonths = BILLING_CYCLES[payment.billingCycle];
    const planLimits = PLAN_LIMITS[payment.plan];

    if (!durationMonths || !planLimits) {
      return res.status(400).json({
        success: false,
        message: "Invalid subscription configuration.",
      });
    }

    const existingSubscription = await Subscription.findOne({
      userId: req.user._id,
      paymentId: payment._id,
    });
    if (existingSubscription) {
      payment.razorpayPaymentId = razorpay_payment_id;
      payment.razorpaySignature = razorpay_signature;
      payment.paymentStatus = "success";
      payment.isVerified = true;
      payment.subscriptionId = existingSubscription._id;
      payment.paymentDate = payment.paymentDate || new Date();
      payment.invoiceNumber =
        payment.invoiceNumber || `INV-${payment._id}`;
      payment.verificationStartedAt = null;
      await payment.save();
      await notifyPaymentOutcome({
        paymentId: payment._id,
        type: "success",
      });
      return res.status(200).json({
        success: true,
        message: "Payment already verified.",
        subscription: existingSubscription,
      });
    }

    previousStatus =
      payment.paymentStatus === "verifying"
        ? "pending"
        : payment.paymentStatus;
    const claimedPayment = await claimPaymentVerification({
      paymentModel: Payment,
      paymentId: payment._id,
      razorpayPaymentId: razorpay_payment_id,
      razorpaySignature: razorpay_signature,
    });
    if (!claimedPayment) {
      const currentPayment = await Payment.findById(payment._id);
      if (currentPayment?.paymentStatus === "success" && currentPayment.isVerified) {
        return verifiedPaymentResponse(
          res,
          currentPayment,
          "Payment already verified."
        );
      }
      return res.status(409).json({
        success: false,
        message: "Payment verification is already in progress.",
      });
    }

    const now = new Date();
    const session = await mongoose.startSession();
    let newSubscription;
    try {
      await session.withTransaction(async () => {
        const verificationClaim = await Payment.findOne({
          _id: payment._id,
          paymentStatus: "verifying",
          razorpayPaymentId: razorpay_payment_id,
        }).session(session);
        if (!verificationClaim) {
          throw new Error("Payment verification claim was lost.");
        }

        newSubscription = await createPaidSubscriptionFromPayment({
          userId: req.user._id,
          payment,
          now,
          session,
          subscriptionModel: Subscription,
          paymentModel: Payment,
        });

        const finalizedPayment = await Payment.updateOne(
          {
            _id: payment._id,
            paymentStatus: "verifying",
            razorpayPaymentId: razorpay_payment_id,
          },
          {
            $set: {
              razorpayPaymentId: razorpay_payment_id,
              razorpaySignature: razorpay_signature,
              paymentStatus: "success",
              isVerified: true,
              paymentDate: now,
              subscriptionId: newSubscription._id,
              invoiceNumber: `INV-${payment._id}`,
              verificationStartedAt: null,
              failureReason: null,
            },
          },
          { session }
        );
        if (finalizedPayment.modifiedCount !== 1) {
          throw new Error("Payment finalization did not update its record.");
        }
      });
    } finally {
      await session.endSession();
    }

    await notifyPaymentOutcome({
      paymentId: payment._id,
      type: "success",
    });

    return res.status(200).json({
      success: true,
      message:
        newSubscription.status === "scheduled"
          ? "Payment verified and subscription downgrade scheduled successfully."
          : "Payment verified and subscription activated successfully.",
      subscription: newSubscription,
    });
  } catch (error) {
    if (payment && previousStatus) {
      const subscription = await Subscription.findOne({
        userId: req.user._id,
        paymentId: payment._id,
      });
      if (subscription) {
        try {
          await Payment.updateOne(
            { _id: payment._id, paymentStatus: "verifying" },
            {
              $set: {
                paymentStatus: "success",
                isVerified: true,
                subscriptionId: subscription._id,
                paymentDate: payment.paymentDate || new Date(),
                invoiceNumber: `INV-${payment._id}`,
                verificationStartedAt: null,
                failureReason: null,
              },
            }
          );
          await notifyPaymentOutcome({
            paymentId: payment._id,
            type: "success",
          });
          return res.status(200).json({
            success: true,
            message:
              subscription.status === "scheduled"
                ? "Payment verified and subscription downgrade scheduled successfully."
                : "Payment verified and subscription activated successfully.",
            subscription,
          });
        } catch (recoveryError) {
          console.error(
            "Payment finalization recovery failed:",
            recoveryError.code || "UNKNOWN"
          );
        }
      } else {
        try {
          await markVerificationFailed(payment, previousStatus);
        } catch (releaseError) {
          console.error(
            "Payment verification claim release failed:",
            releaseError.code || "UNKNOWN"
          );
        }
      }
    }
    console.error("Payment verification failed:", error.status || error.code || "UNKNOWN");

    return res.status(error.status || 500).json({
      success: false,
      message: error.status
        ? error.message
        : "Unable to verify payment. Retry verification if your payment was captured.",
    });
  }
};

// GET USER PAYMENT HISTORY
export const getPaymentHistory = async (req, res) => {
  try {
    const payments = await Payment.find({
      userId: req.user._id,
    })
      .sort({ createdAt: -1 })
      .select("-razorpaySignature");

    return res.status(200).json({
      success: true,
      payments,
    });
  } catch (error) {
    console.error("Payment history error:", error);

    return res.status(500).json({
      success: false,
      message: "Unable to fetch payment history",
    });
  }
};

// DOWNLOAD SUBSCRIPTION INVOICE
export const downloadInvoice = async (req, res) => {
  try {
    const payment = await Payment.findOne({
      _id: req.params.paymentId,
      userId: req.user._id,
      paymentStatus: "success",
      isVerified: true,
    });

    if (!payment) {
      return res.status(404).json({
        success: false,
        message: "Verified invoice not found",
      });
    }

    const doc = new PDFDocument({
      margin: 50,
      size: "A4",
    });

    res.setHeader("Content-Type", "application/pdf");

    res.setHeader(
      "Content-Disposition",
      `attachment; filename=Invoice-${payment.invoiceNumber || payment._id}.pdf`
    );

    doc.pipe(res);

    // Invoice heading
    doc
      .fontSize(24)
      .font("Helvetica-Bold")
      .text("SUBSCRIPTION INVOICE", {
        align: "center",
      });

    doc.moveDown(2);

    // Invoice details
    doc.fontSize(12).font("Helvetica");

    doc.text(`Invoice Number: ${payment.invoiceNumber || "N/A"}`);

    doc.text(
      `Payment Date: ${
        payment.paymentDate
          ? new Date(payment.paymentDate).toLocaleDateString("en-IN")
          : "N/A"
      }`
    );

    doc.text(
      `Billing Cycle: ${payment.billingCycle || "N/A"}`
    );

    doc.moveDown();

    // Subscription details
    doc.font("Helvetica-Bold").text("SUBSCRIPTION DETAILS");

    doc.font("Helvetica");

    doc.text(`Plan: ${payment.plan}`);
    doc.text(`Amount: Rs. ${payment.amount}`);
    doc.text(`Currency: ${payment.currency}`);
    doc.text(`Payment Status: ${payment.paymentStatus}`);

    doc.moveDown();

    // Transaction details
    doc.font("Helvetica-Bold").text("TRANSACTION DETAILS");

    doc.font("Helvetica");

    doc.text(
      `Transaction ID: ${payment.razorpayPaymentId || "N/A"}`
    );

    doc.text(
      `Order ID: ${payment.razorpayOrderId || "N/A"}`
    );

    doc.moveDown(3);

    doc
      .font("Helvetica-Bold")
      .text("Thank you for your subscription!", {
        align: "center",
      });

    doc
      .font("Helvetica")
      .fontSize(9)
      .text("This is a computer-generated invoice.", {
        align: "center",
      });

    doc.end();
  } catch (error) {
    console.error("Invoice generation error:", error);

    if (!res.headersSent) {
      return res.status(500).json({
        success: false,
        message: "Unable to generate invoice",
      });
    }
  }
};