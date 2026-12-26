import { createHmac, randomInt, timingSafeEqual } from "crypto";
import mongoose from "mongoose";
import admin from "../config/firebaseAdmin.js";
import LoginActivity from "../Modals/LoginActivity.js";
import LoginChallenge from "../Modals/LoginChallenge.js";
import User from "../Modals/Auth.js";
import TrustedDevice from "../Modals/TrustedDevice.js";
import {
  clearAuthCookies,
  clearSessionCookie,
  consumeSecurityRateLimit,
  createOpaqueToken,
  DEVICE_LIFETIME_MS,
  getClientInformation,
  hashToken,
  readCookie,
  SESSION_COOKIE,
  SESSION_LIFETIME_MS,
  setAuthCookies,
  TRUSTED_DEVICE_COOKIE,
  verifyFirebaseIdentity,
} from "../services/authSecurity.js";
import {
  assertEmailDeliveryConfigured,
  sendLoginOtp,
} from "../services/email.js";

const OTP_LIFETIME_MS = 10 * 60 * 1000;
const RATE_WINDOW_MS = 30 * 60 * 1000;
const RESEND_COOLDOWN_MS = 60 * 1000;
const MAX_OTP_SENDS = 3;
const MAX_OTP_ATTEMPTS = 5;
const IP_RATE_WINDOW_MS = 15 * 60 * 1000;

const isIpRateLimited = async (req, action, limit) => {
  const { ipAddress } = getClientInformation(req);
  try {
    return !(await consumeSecurityRateLimit(
      `${action}:${hashToken(ipAddress || "unknown")}`,
      limit,
      IP_RATE_WINDOW_MS
    ));
  } catch (error) {
    console.error("Security rate limit check failed:", error.code || "DB_ERROR");
    const unavailable = new Error(
      "Security checks are temporarily unavailable."
    );
    unavailable.status = 503;
    throw unavailable;
  }
};

const otpHash = (challengeId, code) => {
  const secret = process.env.OTP_HASH_SECRET;
  if (!secret || Buffer.byteLength(secret) < 32) {
    throw new Error("OTP_HASH_SECRET_NOT_CONFIGURED");
  }

  return createHmac("sha256", secret)
    .update(`${challengeId}:${code}`)
    .digest("hex");
};

const getIdentity = async (req, createIfMissing = false) => {
  if (!createIfMissing) return verifyFirebaseIdentity(req);

  const authorization = req.headers.authorization || "";
  if (!authorization.startsWith("Bearer ")) {
    const error = new Error("Authentication token required");
    error.status = 401;
    throw error;
  }

  const decodedToken = await admin.verifyIdToken(
    authorization.slice("Bearer ".length),
    true
  );
  if (!decodedToken.email || decodedToken.email_verified !== true) {
    const error = new Error("A verified email address is required");
    error.status = 403;
    throw error;
  }

  const email = decodedToken.email.trim().toLowerCase();
  let user = await User.findOne({ email });
  if (!user && createIfMissing) {
    user = await User.create({
      email,
      name: decodedToken.name || "",
      image: decodedToken.picture || "",
    });
  }

  if (!user) {
    const error = new Error("User account not found");
    error.status = 401;
    throw error;
  }

  return { decodedToken, user };
};

const metadataChanged = (device, current) =>
  device.ipAddress !== current.ipAddress ||
  device.browser !== current.browser ||
  (device.browserVersion || "").split(".")[0] !==
    (current.browserVersion || "").split(".")[0] ||
  device.operatingSystem !== current.operatingSystem ||
  device.device !== current.device;

const maskEmail = (email) => {
  const [name, domain] = email.split("@");
  return `${name.slice(0, 1)}***@${domain}`;
};

const sendOtpChallenge = async (
  req,
  res,
  user,
  trustedDevice,
  forceResend = false
) => {
  assertEmailDeliveryConfigured();
  const currentTime = new Date();
  const currentMetadata = getClientInformation(req);
  let challenge = await LoginChallenge.findOne({ userId: user._id });
  const windowExpired =
    !challenge ||
    currentTime.getTime() - challenge.windowStartedAt.getTime() >=
      RATE_WINDOW_MS;

  if (challenge && !windowExpired && challenge.otpExpiresAt > currentTime) {
    const resendAfter =
      challenge.lastSentAt.getTime() + RESEND_COOLDOWN_MS;
    if (!forceResend) {
      await LoginChallenge.updateOne(
        { _id: challenge._id, challengeId: challenge.challengeId },
        { $set: { trustedDeviceId: trustedDevice?._id || null } }
      );
      return res.status(202).json({
        requiresOtp: true,
        challengeId: challenge.challengeId,
        expiresAt: challenge.otpExpiresAt,
        resendAfter: new Date(resendAfter),
        email: maskEmail(user.email),
      });
    }
    if (resendAfter > currentTime.getTime()) {
      return res.status(429).json({
        code: "OTP_RESEND_COOLDOWN",
        retryAfter: Math.ceil(
          (resendAfter - currentTime.getTime()) / 1000
        ),
        message: "Please wait before requesting another code.",
      });
    }
  }

  if (
    challenge &&
    !windowExpired &&
    challenge.attemptsInWindow >= MAX_OTP_ATTEMPTS
  ) {
    return res.status(429).json({
      code: "OTP_ATTEMPT_LIMIT",
      message: "Too many incorrect codes. Try again later.",
    });
  }

  const sendsInWindow = windowExpired ? 0 : challenge.sendsInWindow;
  if (sendsInWindow >= MAX_OTP_SENDS) {
    return res.status(429).json({
      code: "OTP_RESEND_LIMIT",
      message: "Too many verification emails. Try again later.",
    });
  }

  if (
    challenge &&
    challenge.lastSentAt.getTime() + RESEND_COOLDOWN_MS >
      currentTime.getTime()
  ) {
    const retryAfter = Math.ceil(
      (challenge.lastSentAt.getTime() +
        RESEND_COOLDOWN_MS -
        currentTime.getTime()) /
        1000
    );
    return res.status(429).json({
      code: "OTP_RESEND_COOLDOWN",
      retryAfter,
      message: "Please wait before requesting another code.",
    });
  }

  const challengeId = createOpaqueToken();
  const code = String(randomInt(100000, 1000000));
  const challengeWindowStartedAt = windowExpired
    ? currentTime
    : challenge.windowStartedAt;
  const sends = sendsInWindow + 1;
  const expiresAt = new Date(currentTime.getTime() + OTP_LIFETIME_MS);

  if (!challenge) {
    try {
      challenge = await LoginChallenge.create({
        userId: user._id,
        challengeId,
        otpHash: otpHash(challengeId, code),
        otpExpiresAt: expiresAt,
        attemptsInWindow: 0,
        sendsInWindow: sends,
        windowStartedAt: challengeWindowStartedAt,
        lastSentAt: currentTime,
        trustedDeviceId: trustedDevice?._id || null,
        expiresAt: new Date(
          currentTime.getTime() + 24 * 60 * 60 * 1000
        ),
      });
    } catch (error) {
      if (error.code === 11000) {
        return res.status(429).json({
          code: "OTP_REQUEST_IN_PROGRESS",
          message: "A verification request is already in progress.",
        });
      }
      throw error;
    }
  } else {
    const updatedChallenge = await LoginChallenge.findOneAndUpdate(
      {
        _id: challenge._id,
        sendsInWindow: challenge.sendsInWindow,
        lastSentAt: challenge.lastSentAt,
      },
      {
        $set: {
          challengeId,
          otpHash: otpHash(challengeId, code),
          otpExpiresAt: expiresAt,
          attemptsInWindow: windowExpired
            ? 0
            : challenge.attemptsInWindow,
          sendsInWindow: sends,
          windowStartedAt: challengeWindowStartedAt,
          lastSentAt: currentTime,
          trustedDeviceId: trustedDevice?._id || null,
          expiresAt: new Date(
            currentTime.getTime() + 24 * 60 * 60 * 1000
          ),
        },
      },
      { new: true }
    );
    if (!updatedChallenge) {
      return res.status(429).json({
        code: "OTP_REQUEST_IN_PROGRESS",
        message: "A verification request is already in progress.",
      });
    }
    challenge = updatedChallenge;
  }

  try {
    await sendLoginOtp(user.email, code);
  } catch (error) {
    console.error(
      "Security OTP email delivery failed:",
      error.code || "SMTP_ERROR"
    );
    return res.status(503).json({
      code: "OTP_DELIVERY_UNAVAILABLE",
      message: "Email verification is temporarily unavailable.",
    });
  }

  return res.status(202).json({
    requiresOtp: true,
    challengeId,
    expiresAt,
    resendAfter: new Date(currentTime.getTime() + RESEND_COOLDOWN_MS),
    email: maskEmail(user.email),
  });
};

const createSession = async (
  res,
  user,
  metadata,
  trustedDevice,
  existingDeviceToken = ""
) => {
  const deviceToken = existingDeviceToken || createOpaqueToken();
  const sessionToken = createOpaqueToken();
  const now = new Date();

  if (trustedDevice) {
    if (!existingDeviceToken) {
      await LoginActivity.updateMany(
        {
          userId: user._id,
          trustedDeviceId: trustedDevice._id,
          revokedAt: null,
        },
        { $set: { revokedAt: now } }
      );
    }

    trustedDevice.tokenHash = hashToken(deviceToken);
    trustedDevice.browser = metadata.browser;
    trustedDevice.browserVersion = metadata.browserVersion;
    trustedDevice.operatingSystem = metadata.operatingSystem;
    trustedDevice.device = metadata.device;
    trustedDevice.ipAddress = metadata.ipAddress;
    trustedDevice.city = metadata.city;
    trustedDevice.country = metadata.country;
    trustedDevice.lastSeenAt = now;
    trustedDevice.expiresAt = new Date(now.getTime() + DEVICE_LIFETIME_MS);
    trustedDevice.pendingVerification = false;
    trustedDevice.revokedAt = null;
    await trustedDevice.save();
  } else {
    trustedDevice = await TrustedDevice.create({
      userId: user._id,
      tokenHash: hashToken(deviceToken),
      ...metadata,
      trustedAt: now,
      lastSeenAt: now,
      expiresAt: new Date(now.getTime() + DEVICE_LIFETIME_MS),
    });
  }

  const session = await LoginActivity.create({
    userId: user._id,
    trustedDeviceId: trustedDevice._id,
    sessionTokenHash: hashToken(sessionToken),
    ...metadata,
    loginAt: now,
    lastSeenAt: now,
    expiresAt: new Date(now.getTime() + SESSION_LIFETIME_MS),
  });

  setAuthCookies(res, deviceToken, sessionToken);
  return { session, trustedDevice };
};

export const login = async (req, res) => {
  try {
    if (await isIpRateLimited(req, "login", 30)) {
      return res.status(429).json({
        code: "LOGIN_RATE_LIMIT",
        message: "Too many sign-in requests. Try again later.",
      });
    }

    const { user } = await getIdentity(req, true);
    const currentMetadata = getClientInformation(req);
    const rawDeviceToken = readCookie(req, TRUSTED_DEVICE_COOKIE);
    const trustedDevice = rawDeviceToken
      ? await TrustedDevice.findOne({
          userId: user._id,
          tokenHash: hashToken(rawDeviceToken),
          revokedAt: null,
          expiresAt: { $gt: new Date() },
        })
      : null;

    if (
      trustedDevice &&
      !trustedDevice.pendingVerification &&
      !metadataChanged(trustedDevice, currentMetadata)
    ) {
      trustedDevice.lastSeenAt = new Date();
      await trustedDevice.save();

      const rawSessionToken = readCookie(req, SESSION_COOKIE);
      const sessionRecord = rawSessionToken
        ? await LoginActivity.findOne({
            userId: user._id,
            trustedDeviceId: trustedDevice._id,
            sessionTokenHash: hashToken(rawSessionToken),
          })
        : null;
      const session =
        sessionRecord &&
        !sessionRecord.revokedAt &&
        sessionRecord.expiresAt > new Date()
          ? sessionRecord
          : null;

      if (session) {
        const now = new Date();
        if (now.getTime() - session.lastSeenAt.getTime() > 5 * 60 * 1000) {
          session.lastSeenAt = now;
          await session.save();
        }
        return res.status(200).json({ result: user });
      }

      if (sessionRecord?.revokedAt) {
        trustedDevice.pendingVerification = true;
        await trustedDevice.save();
        return await sendOtpChallenge(
          req,
          res,
          user,
          trustedDevice,
          false
        );
      }

      await createSession(
        res,
        user,
        currentMetadata,
        trustedDevice,
        rawDeviceToken
      );
      return res.status(200).json({ result: user });
    }

    if (trustedDevice && !trustedDevice.pendingVerification) {
      trustedDevice.pendingVerification = true;
      await trustedDevice.save();
    }

    return await sendOtpChallenge(
      req,
      res,
      user,
      trustedDevice,
      false
    );
  } catch (error) {
    if (error.message === "OTP_EMAIL_NOT_CONFIGURED") {
      return res.status(503).json({
        code: "OTP_DELIVERY_UNAVAILABLE",
        message: "Email verification is not configured on the server.",
      });
    }
    if (error.message === "OTP_HASH_SECRET_NOT_CONFIGURED") {
      return res.status(503).json({
        code: "OTP_SECURITY_NOT_CONFIGURED",
        message: "Email verification is not configured on the server.",
      });
    }
    if (error.status) {
      return res.status(error.status).json({ message: error.message });
    }
    console.error("Secure login failed:", error.code || "AUTH_ERROR");
    return res.status(401).json({ message: "Authentication failed" });
  }
};

export const resendLoginOtp = async (req, res) => {
  try {
    if (await isIpRateLimited(req, "otp-resend", 10)) {
      return res.status(429).json({
        code: "OTP_RESEND_RATE_LIMIT",
        message: "Too many resend requests. Try again later.",
      });
    }

    const { user } = await getIdentity(req);
    const challenge = await LoginChallenge.findOne({
      userId: user._id,
      challengeId: req.body?.challengeId,
    });
    if (!challenge) {
      return res.status(410).json({
        code: "OTP_CHALLENGE_EXPIRED",
        message: "This verification request has expired. Sign in again.",
      });
    }

    const trustedDevice = challenge.trustedDeviceId
      ? await TrustedDevice.findOne({
          _id: challenge.trustedDeviceId,
          userId: user._id,
          revokedAt: null,
          expiresAt: { $gt: new Date() },
        })
      : null;

    return await sendOtpChallenge(
      req,
      res,
      user,
      trustedDevice,
      true
    );
  } catch (error) {
    if (
      error.message === "OTP_EMAIL_NOT_CONFIGURED" ||
      error.message === "OTP_HASH_SECRET_NOT_CONFIGURED"
    ) {
      return res.status(503).json({
        code: "OTP_DELIVERY_UNAVAILABLE",
        message: "Email verification is not configured on the server.",
      });
    }
    if (error.status) {
      return res.status(error.status).json({ message: error.message });
    }
    console.error("OTP resend failed:", error.code || "AUTH_ERROR");
    return res.status(401).json({ message: "Authentication failed" });
  }
};

export const verifyLoginOtp = async (req, res) => {
  try {
    if (await isIpRateLimited(req, "otp-verify", 15)) {
      return res.status(429).json({
        code: "OTP_VERIFY_RATE_LIMIT",
        message: "Too many verification attempts. Try again later.",
      });
    }

    const { user } = await getIdentity(req);
    const { challengeId, code } = req.body || {};
    if (
      typeof challengeId !== "string" ||
      typeof code !== "string" ||
      !/^\d{6}$/.test(code)
    ) {
      return res.status(400).json({
        code: "OTP_INVALID",
        message: "Enter the 6-digit verification code.",
      });
    }

    const currentTime = new Date();
    const challenge = await LoginChallenge.findOneAndUpdate(
      {
        userId: user._id,
        challengeId,
        otpExpiresAt: { $gt: currentTime },
        attemptsInWindow: { $lt: MAX_OTP_ATTEMPTS },
      },
      { $inc: { attemptsInWindow: 1 } },
      { new: true }
    );

    if (!challenge) {
      const existing = await LoginChallenge.findOne({
        userId: user._id,
        challengeId,
      });
      if (existing?.attemptsInWindow >= MAX_OTP_ATTEMPTS) {
        return res.status(429).json({
          code: "OTP_ATTEMPT_LIMIT",
          message: "Too many incorrect codes. Request a new code later.",
        });
      }
      return res.status(410).json({
        code: "OTP_CHALLENGE_EXPIRED",
        message: "This verification code has expired. Request a new one.",
      });
    }

    const candidateHash = otpHash(challengeId, code);
    const storedHash = Buffer.from(challenge.otpHash, "hex");
    const candidate = Buffer.from(candidateHash, "hex");
    if (
      storedHash.length !== candidate.length ||
      !timingSafeEqual(storedHash, candidate)
    ) {
      return res.status(400).json({
        code: "OTP_INVALID",
        attemptsRemaining: Math.max(
          0,
          MAX_OTP_ATTEMPTS - challenge.attemptsInWindow
        ),
        message: "The verification code is incorrect.",
      });
    }

    const consumedChallenge = await LoginChallenge.findOneAndDelete({
      userId: user._id,
      challengeId,
      otpHash: challenge.otpHash,
      otpExpiresAt: { $gt: new Date() },
    });
    if (!consumedChallenge) {
      return res.status(409).json({
        code: "OTP_ALREADY_USED",
        message: "This verification code has already been used.",
      });
    }

    const existingDevice = challenge.trustedDeviceId
      ? await TrustedDevice.findOne({
          _id: challenge.trustedDeviceId,
          userId: user._id,
        })
      : null;

    const metadata = getClientInformation(req);
    await createSession(
      res,
      user,
      metadata,
      existingDevice
    );

    return res.status(200).json({ result: user });
  } catch (error) {
    if (error.message === "OTP_HASH_SECRET_NOT_CONFIGURED") {
      return res.status(503).json({
        code: "OTP_SECURITY_NOT_CONFIGURED",
        message: "Email verification is not configured on the server.",
      });
    }
    if (error.status) {
      return res.status(error.status).json({ message: error.message });
    }
    console.error("OTP verification failed:", error.code || "AUTH_ERROR");
    return res.status(401).json({ message: "Authentication failed" });
  }
};

export const logout = async (req, res) => {
  await LoginActivity.updateOne(
    { _id: req.session._id, userId: req.user._id, revokedAt: null },
    { $set: { revokedAt: new Date() } }
  );
  clearSessionCookie(res);
  return res.status(200).json({ message: "Signed out" });
};

export const getSecurityOverview = async (req, res) => {
  try {
    const [sessions, devices] = await Promise.all([
      LoginActivity.find({ userId: req.user._id })
        .sort({ loginAt: -1 })
        .limit(50)
        .select(
          "trustedDeviceId ipAddress browser browserVersion operatingSystem device city country loginAt lastSeenAt expiresAt revokedAt"
        )
        .lean(),
      TrustedDevice.find({ userId: req.user._id })
        .sort({ lastSeenAt: -1 })
        .limit(50)
        .select(
          "browser browserVersion operatingSystem device ipAddress city country trustedAt lastSeenAt expiresAt pendingVerification revokedAt"
        )
        .lean(),
    ]);

    const now = new Date();
    return res.status(200).json({
      sessions: sessions.map((session) => ({
        ...session,
        isCurrent: String(session._id) === String(req.session._id),
        isActive: !session.revokedAt && session.expiresAt > now,
      })),
      devices: devices.map((device) => ({
        ...device,
        isCurrent:
          String(device._id) === String(req.trustedDevice._id),
        isTrusted:
          !device.revokedAt &&
          !device.pendingVerification &&
          device.expiresAt > now,
      })),
    });
  } catch (error) {
    console.error("Security overview failed:", error.code || "DB_ERROR");
    return res.status(500).json({
      message: "Unable to load security information.",
    });
  }
};

export const revokeOtherSessions = async (req, res) => {
  try {
    const result = await LoginActivity.updateMany(
      {
        userId: req.user._id,
        _id: { $ne: req.session._id },
        revokedAt: null,
        expiresAt: { $gt: new Date() },
      },
      { $set: { revokedAt: new Date() } }
    );

    return res.status(200).json({ revokedCount: result.modifiedCount });
  } catch (error) {
    console.error("Session revocation failed:", error.code || "DB_ERROR");
    return res.status(500).json({
      message: "Unable to revoke other sessions.",
    });
  }
};

export const revokeTrustedDevice = async (req, res) => {
  try {
    const { deviceId } = req.params;
    if (!mongoose.Types.ObjectId.isValid(deviceId)) {
      return res.status(400).json({ message: "Invalid device ID." });
    }

    const device = await TrustedDevice.findOneAndUpdate(
      {
        _id: deviceId,
        userId: req.user._id,
        revokedAt: null,
        expiresAt: { $gt: new Date() },
      },
      { $set: { revokedAt: new Date() } },
      { new: true }
    );
    if (!device) {
      return res.status(404).json({ message: "Trusted device not found." });
    }

    await LoginActivity.updateMany(
      {
        userId: req.user._id,
        trustedDeviceId: device._id,
        revokedAt: null,
      },
      { $set: { revokedAt: new Date() } }
    );

    if (String(device._id) === String(req.trustedDevice._id)) {
      clearAuthCookies(res);
    }

    return res.status(200).json({ message: "Trusted device revoked." });
  } catch (error) {
    console.error("Trusted device revocation failed:", error.code || "DB_ERROR");
    return res.status(500).json({
      message: "Unable to revoke trusted device.",
    });
  }
};
