import mongoose from "mongoose";

const paymentNotificationSchema = new mongoose.Schema(
  {
    paymentId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Payment",
      required: true,
    },
    type: {
      type: String,
      enum: ["success", "failed", "cancelled"],
      required: true,
    },
    status: {
      type: String,
      enum: ["pending", "sending", "sent", "failed"],
      default: "pending",
      required: true,
    },
    claimedAt: {
      type: Date,
      default: null,
    },
    sentAt: {
      type: Date,
      default: null,
    },
    failureCode: {
      type: String,
      default: null,
    },
  },
  {
    timestamps: true,
    autoIndex: false,
  }
);

paymentNotificationSchema.index(
  { paymentId: 1, type: 1 },
  { unique: true, name: "unique_payment_notification_type" }
);

paymentNotificationSchema.index({ status: 1, claimedAt: 1 });

export default mongoose.model(
  "PaymentNotification",
  paymentNotificationSchema
);
