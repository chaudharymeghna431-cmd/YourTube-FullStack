import mongoose from "mongoose";

const paymentSchema = new mongoose.Schema(
  {
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "user",
      required: true,
      index: true,
    },

    clientRequestId: {
      type: String,
      maxlength: 64,
      default: undefined,
    },

    subscriptionId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Subscription",
      default: null,
    },

    plan: {
      type: String,
      enum: ["Bronze", "Silver", "Gold"],
      required: true,
    },

    billingCycle: {
      type: String,
      enum: ["monthly", "quarterly", "yearly"],
      default: "monthly",
      required: true,
    },

    amount: {
      type: Number,
      required: true,
      min: 0,
    },

    currency: {
      type: String,
      default: "INR",
      required: true,
    },

    paymentStatus: {
      type: String,
      enum: ["pending", "verifying", "success", "failed", "cancelled"],
      default: "pending",
      required: true,
    },

    razorpayOrderId: {
      type: String,
      default: undefined,
    },

    razorpayPaymentId: {
      type: String,
      default: undefined,
    },

    razorpaySignature: {
      type: String,
      default: null,
      select: false,
    },

    isVerified: {
      type: Boolean,
      default: false,
    },

    paymentDate: {
      type: Date,
      default: null,
    },

    verificationStartedAt: {
      type: Date,
      default: null,
    },

    invoiceNumber: {
      type: String,
      default: null,
    },

    failureReason: {
      type: String,
      default: null,
    },
  },
  {
    timestamps: true,
    autoIndex: false,
  }
);

// Unique Razorpay Order ID
paymentSchema.index(
  { razorpayOrderId: 1 },
  {
    unique: true,
    name: "unique_razorpay_order_id_string",
    partialFilterExpression: {
      razorpayOrderId: { $type: "string" },
    },
  }
);

paymentSchema.index(
  { userId: 1, clientRequestId: 1 },
  {
    unique: true,
    partialFilterExpression: {
      clientRequestId: { $type: "string" },
    },
  }
);

// Unique Razorpay Payment ID
paymentSchema.index(
  { razorpayPaymentId: 1 },
  {
    unique: true,
    name: "unique_razorpay_payment_id_string",
    partialFilterExpression: {
      razorpayPaymentId: { $type: "string" },
    },
  }
);

// Payment history lookup
paymentSchema.index({
  userId: 1,
  createdAt: -1,
});

const Payment = mongoose.model("Payment", paymentSchema);

export default Payment;