import Payment from "../Modals/Payment.js";
import PaymentNotification from "../Modals/PaymentNotification.js";
import Subscription from "../Modals/Subscription.js";
import User from "../Modals/Auth.js";
import { sendPaymentNotification } from "./email.js";

const PAYMENT_STATUS_BY_NOTIFICATION = {
  success: "success",
  failed: "failed",
  cancelled: "cancelled",
};

const logNotificationError = (message, error) => {
  console.error(
    message,
    error?.code || error?.name || "UNKNOWN"
  );
};

const getOrCreateNotification = async (
  paymentId,
  type,
  notificationModel
) => {
  try {
    return await notificationModel.findOneAndUpdate(
      { paymentId, type },
      {
        $setOnInsert: {
          paymentId,
          type,
          status: "pending",
        },
      },
      { upsert: true, new: true, setDefaultsOnInsert: true }
    );
  } catch (error) {
    if (error.code !== 11000) throw error;
    return notificationModel.findOne({ paymentId, type });
  }
};

export const notifyPaymentOutcome = async ({
  paymentId,
  type,
  paymentModel = Payment,
  notificationModel = PaymentNotification,
  subscriptionModel = Subscription,
  userModel = User,
  sendEmail = sendPaymentNotification,
}) => {
  try {
    const expectedStatus = PAYMENT_STATUS_BY_NOTIFICATION[type];
    if (!expectedStatus) {
      throw new TypeError("Invalid payment notification type.");
    }

    const payment = await paymentModel.findById(paymentId);
    if (
      !payment ||
      payment.paymentStatus !== expectedStatus ||
      (type === "success" && !payment.isVerified)
    ) {
      return;
    }

    let subscription = null;
    if (type === "success") {
      subscription = await subscriptionModel.findOne({
        userId: payment.userId,
        paymentId: payment._id,
      });
      if (!subscription) {
        console.error(
          "Payment confirmation email skipped:",
          "FINALIZED_SUBSCRIPTION_MISSING"
        );
        return;
      }
    }

    const user = await userModel.findById(payment.userId);
    if (!user?.email) {
      console.error("Payment notification skipped:", "RECIPIENT_EMAIL_MISSING");
      return;
    }

    const notification = await getOrCreateNotification(
      payment._id,
      type,
      notificationModel
    );
    if (!notification || notification.status !== "pending") return;

    const claimedNotification = await notificationModel.findOneAndUpdate(
      { _id: notification._id, status: "pending" },
      {
        $set: {
          status: "sending",
          claimedAt: new Date(),
          failureCode: null,
        },
      },
      { new: true }
    );
    if (!claimedNotification) return;

    try {
      await sendEmail(user.email, {
        type,
        plan: payment.plan,
        billingCycle: payment.billingCycle,
        amount: payment.amount,
        currency: payment.currency,
        transactionId: payment.razorpayPaymentId,
        paymentDate: payment.paymentDate,
        invoiceNumber: payment.invoiceNumber,
        subscriptionStatus: subscription?.status,
        subscriptionStartDate: subscription?.startDate,
        subscriptionExpiry: subscription?.expiryDate,
      });
    } catch (error) {
      try {
        await notificationModel.updateOne(
          { _id: claimedNotification._id, status: "sending" },
          {
            $set: {
              status: "failed",
              failureCode: "DELIVERY_FAILED",
            },
          }
        );
      } catch (stateError) {
        logNotificationError(
          "Unable to record payment email delivery failure:",
          stateError
        );
      }
      logNotificationError("Payment email delivery failed:", error);
      return;
    }

    try {
      const result = await notificationModel.updateOne(
        { _id: claimedNotification._id, status: "sending" },
        {
          $set: {
            status: "sent",
            sentAt: new Date(),
            failureCode: null,
          },
        }
      );
      if (result.modifiedCount !== 1) {
        console.error(
          "Payment email sent but delivery state was not finalized:",
          "NOTIFICATION_STATE_CHANGED"
        );
      }
    } catch (error) {
      logNotificationError(
        "Payment email sent but delivery state update failed:",
        error
      );
    }
  } catch (error) {
    logNotificationError("Payment notification processing failed:", error);
  }
};
