import LoginActivity from "../Modals/LoginActivity.js";
import TrustedDevice from "../Modals/TrustedDevice.js";
import {
  hashToken,
  readCookie,
  SESSION_COOKIE,
  TRUSTED_DEVICE_COOKIE,
  verifyFirebaseIdentity,
} from "../services/authSecurity.js";

const verifyFirebaseToken = async (req, res, next) => {
  try {
    const { user, decodedToken } = await verifyFirebaseIdentity(req);
    const trustedDeviceToken = readCookie(req, TRUSTED_DEVICE_COOKIE);
    const sessionToken = readCookie(req, SESSION_COOKIE);

    if (!trustedDeviceToken || !sessionToken) {
      return res.status(403).json({
        code: "SECURITY_VERIFICATION_REQUIRED",
        message: "Verify this device before accessing your account.",
      });
    }

    const trustedDevice = await TrustedDevice.findOne({
      userId: user._id,
      tokenHash: hashToken(trustedDeviceToken),
      revokedAt: null,
      expiresAt: { $gt: new Date() },
      pendingVerification: false,
    });
    if (!trustedDevice) {
      return res.status(403).json({
        code: "SECURITY_VERIFICATION_REQUIRED",
        message: "Verify this device before accessing your account.",
      });
    }

    const session = await LoginActivity.findOne({
      userId: user._id,
      trustedDeviceId: trustedDevice._id,
      sessionTokenHash: hashToken(sessionToken),
      revokedAt: null,
      expiresAt: { $gt: new Date() },
    });
    if (!session) {
      return res.status(401).json({
        code: "SESSION_REVOKED",
        message: "This session is no longer active. Sign in again.",
      });
    }

    const now = new Date();
    if (now.getTime() - session.lastSeenAt.getTime() > 5 * 60 * 1000) {
      await LoginActivity.updateOne(
        { _id: session._id, revokedAt: null },
        { $set: { lastSeenAt: now } }
      );
      session.lastSeenAt = now;
    }

    req.user = user;
    req.firebaseUser = decodedToken;
    req.trustedDevice = trustedDevice;
    req.session = session;
    return next();
  } catch (error) {
    if (error.status) {
      return res.status(error.status).json({ message: error.message });
    }

    console.error(
      "Firebase authentication error:",
      error.code || "TOKEN_VERIFICATION_FAILED"
    );
    return res.status(401).json({
      success: false,
      message: "Invalid, expired, or revoked authentication token.",
    });
  }
};

export default verifyFirebaseToken;
