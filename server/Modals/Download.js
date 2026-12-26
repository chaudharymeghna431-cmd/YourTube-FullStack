import mongoose from "mongoose";

const downloadSchema = new mongoose.Schema(
  {
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "user",
      required: true,
      index: true,
    },

    videoId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "videofiles",
      required: true,
    },

    downloadDate: {
      type: Date,
      default: Date.now,
      required: true,
    },

    completedAt: {
      type: Date,
      default: null,
    },

    status: {
      type: String,
      enum: ["pending", "completed", "failed"],
      default: "pending",
      required: true,
    },

    fileName: {
      type: String,
      default: "",
    },

    fileSize: {
      type: Number,
      default: 0,
      min: 0,
    },

    subscriptionPlan: {
      type: String,
      enum: ["Free", "Bronze", "Silver", "Gold"],
      default: "Free",
      required: true,
    },

    ipAddress: {
      type: String,
      default: "",
    },

    deviceInfo: {
      type: String,
      default: "",
    },

    browser: {
      type: String,
      default: "",
    },

    downloadKey: {
      type: String,
      required: true,
    },

    quotaReservationId: {
      type: String,
      default: null,
    },

    errorMessage: {
      type: String,
      default: "",
    },
  },
  {
    timestamps: true,
  }
);

// Prevent duplicate download records for the same key.
downloadSchema.index(
  { userId: 1, downloadKey: 1 },
  { unique: true }
);

// Improve user's download history queries.
downloadSchema.index({
  userId: 1,
  downloadDate: -1,
});

downloadSchema.index(
  { quotaReservationId: 1 },
  { sparse: true }
);

export default mongoose.model("Download", downloadSchema);
