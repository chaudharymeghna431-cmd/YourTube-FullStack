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

    paymentId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Payment",
      default: null,
    },

    plan: {
      type: String,
      enum: ["Free", "Bronze", "Silver", "Gold"],
      default: "Free",
      required: true,
    },

    status: {
      type: String,
      enum: ["active", "expired", "cancelled", "scheduled"],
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

    planChangeVersion: {
      type: Number,
      default: 0,
      min: 0,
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

    quotaReservations: {
      type: [String],
      default: [],
    },

    quotaReservationDetails: {
      type: [
        new mongoose.Schema(
          {
            reservationId: { type: String, required: true },
            createdAt: { type: Date, required: true },
            lastHeartbeatAt: { type: Date, required: true },
            leaseExpiresAt: { type: Date, default: null },
            dailyKey: { type: String, required: true },
            monthlyKey: { type: String, required: true },
            state: {
              type: String,
              enum: ["pending", "active", "cleaning"],
              default: "pending",
              required: true,
            },
            cleanupClaimId: { type: String, default: null },
            cleanupClaimExpiresAt: { type: Date, default: null },
            downloadId: {
              type: mongoose.Schema.Types.ObjectId,
              ref: "Download",
              default: null,
            },
          },
          { _id: false }
        ),
      ],
      default: [],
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

subscriptionSchema.index({
  status: 1,
  expiryDate: 1,
  userId: 1,
});

subscriptionSchema.index({
  userId: 1,
  status: 1,
  startDate: 1,
});

subscriptionSchema.index({
  "quotaReservationDetails.lastHeartbeatAt": 1,
});

subscriptionSchema.index(
  { paymentId: 1 },
  {
    unique: true,
    partialFilterExpression: { paymentId: { $type: "objectId" } },
  }
);

export default mongoose.model(
  "Subscription",
  subscriptionSchema
);