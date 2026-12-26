import mongoose from "mongoose";

const loginActivitySchema = new mongoose.Schema(
  {
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "user",
      required: true,
      index: true,
    },
    trustedDeviceId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "TrustedDevice",
      required: true,
    },
    sessionTokenHash: { type: String, required: true, unique: true },
    ipAddress: { type: String, default: "" },
    browser: { type: String, default: "Unknown" },
    browserVersion: { type: String, default: "" },
    operatingSystem: { type: String, default: "Unknown" },
    device: { type: String, default: "Unknown" },
    city: { type: String, default: null },
    country: { type: String, default: null },
    loginAt: { type: Date, default: Date.now, required: true },
    lastSeenAt: { type: Date, default: Date.now, required: true },
    expiresAt: { type: Date, required: true },
    revokedAt: { type: Date, default: null },
  },
  { timestamps: true }
);

loginActivitySchema.index({ userId: 1, loginAt: -1 });
loginActivitySchema.index({ userId: 1, revokedAt: 1, expiresAt: 1 });

export default mongoose.model("LoginActivity", loginActivitySchema);
