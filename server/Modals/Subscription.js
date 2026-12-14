import mongoose from "mongoose";

export const PLAN_LIMITS = {
  Free: {
    daily: 1,
    monthly: 30,
  },
  Bronze: {
    daily: 3,
    monthly: 60,
  },
  Silver: {
    daily: 5,
    monthly: 120,
  },
  Gold: {
    daily: 10,
    monthly: 300,
  },
};

const subscriptionSchema = new mongoose.Schema(
  {
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "user",
      required: true,
      index: true,
    },

    plan: {
      type: String,
      enum: ["Free", "Bronze", "Silver", "Gold"],
      default: "Free",
      required: true,
    },

    status: {
      type: String,
      enum: ["active", "expired", "cancelled"],
      default: "active",
      required: true,
    },

    startDate: {
      type: Date,
      default: Date.now,
      required: true,
    },

    expiryDate: {
      type: Date,
      default: null,
    },

    cancelAtPeriodEnd: {
      type: Boolean,
      default: false,
    },

    cancelledAt: {
      type: Date,
      default: null,
    },

    cancellationReason: {
      type: String,
      default: null,
    },

    lastRenewalDate: {
      type: Date,
      default: null,
    },

    dailyDownloadLimit: {
      type: Number,
      required: true,
      min: 0,
    },

    monthlyDownloadLimit: {
      type: Number,
      required: true,
      min: 0,
    },

    dailyDownloadsUsed: {
      type: Number,
      default: 0,
      min: 0,
    },

    monthlyDownloadsUsed: {
      type: Number,
      default: 0,
      min: 0,
    },

    dailyUsageDate: {
      type: String,
      default: "",
    },

    monthlyUsageMonth: {
      type: String,
      default: "",
    },
  },
  {
    timestamps: true,
  }
);

// Only one active subscription per user
subscriptionSchema.index(
  { userId: 1 },
  {
    unique: true,
    partialFilterExpression: {
      status: "active",
    },
    name: "unique_active_subscription_per_user",
  }
);

// Subscription lookup
subscriptionSchema.index({
  userId: 1,
  status: 1,
  expiryDate: 1,
});

export default mongoose.model(
  "Subscription",
  subscriptionSchema
);