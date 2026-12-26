import mongoose from "mongoose";

const loginChallengeSchema = new mongoose.Schema(
  {
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "user",
      required: true,
      unique: true,
    },
    challengeId: { type: String, required: true, unique: true },
    otpHash: { type: String, required: true },
    otpExpiresAt: { type: Date, required: true },
    attemptsInWindow: { type: Number, default: 0, min: 0 },
    sendsInWindow: { type: Number, default: 0, min: 0 },
    windowStartedAt: { type: Date, required: true },
    lastSentAt: { type: Date, required: true },
    trustedDeviceId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "TrustedDevice",
      default: null,
    },
    expiresAt: { type: Date, required: true },
  },
  { timestamps: true }
);

loginChallengeSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

export default mongoose.model("LoginChallenge", loginChallengeSchema);
