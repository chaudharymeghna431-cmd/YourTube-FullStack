import mongoose from "mongoose";

const trustedDeviceSchema = new mongoose.Schema(
  {
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "user",
      required: true,
      index: true,
    },
    tokenHash: { type: String, required: true, unique: true },
    browser: { type: String, default: "Unknown" },
    browserVersion: { type: String, default: "" },
    operatingSystem: { type: String, default: "Unknown" },
    device: { type: String, default: "Unknown" },
    ipAddress: { type: String, default: "" },
    city: { type: String, default: null },
    country: { type: String, default: null },
    trustedAt: { type: Date, default: Date.now, required: true },
    lastSeenAt: { type: Date, default: Date.now, required: true },
    expiresAt: { type: Date, required: true },
    pendingVerification: { type: Boolean, default: false },
    revokedAt: { type: Date, default: null },
  },
  { timestamps: true }
);

trustedDeviceSchema.index({ userId: 1, trustedAt: -1 });

export default mongoose.model("TrustedDevice", trustedDeviceSchema);
