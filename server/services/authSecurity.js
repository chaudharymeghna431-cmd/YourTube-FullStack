import { createHash, randomBytes } from "crypto";
import admin from "../config/firebaseAdmin.js";
import User from "../Modals/Auth.js";
import SecurityRateLimit from "../Modals/SecurityRateLimit.js";

export const TRUSTED_DEVICE_COOKIE = "yt_trusted_device";
export const SESSION_COOKIE = "yt_session";
export const SESSION_LIFETIME_MS = 30 * 24 * 60 * 60 * 1000;
export const DEVICE_LIFETIME_MS = 180 * 24 * 60 * 60 * 1000;

export const hashToken = (token) =>
  createHash("sha256").update(token).digest("hex");

export const createOpaqueToken = () => randomBytes(32).toString("hex");

export const consumeSecurityRateLimit = async (
  key,
  limit,
  windowMs
) => {
  const now = new Date();

  for (let attempt = 0; attempt < 4; attempt += 1) {
    const record = await SecurityRateLimit.findOne({ key });
    if (!record) {
      try {
        await SecurityRateLimit.create({
          key,
          count: 1,
          windowStartedAt: now,
          expiresAt: new Date(now.getTime() + windowMs),
        });
        return true;
      } catch (error) {
        if (error.code !== 11000) throw error;
        continue;
      }
    }

    if (record.expiresAt <= now) {
      const updated = await SecurityRateLimit.findOneAndUpdate(
        {
          _id: record._id,
          count: record.count,
          windowStartedAt: record.windowStartedAt,
        },
        {
          $set: {
            count: 1,
            windowStartedAt: now,
            expiresAt: new Date(now.getTime() + windowMs),
          },
        },
        { new: true }
      );
      if (updated) return true;
      continue;
    }

    if (record.count >= limit) return false;

    const updated = await SecurityRateLimit.findOneAndUpdate(
      {
        _id: record._id,
        count: record.count,
        windowStartedAt: record.windowStartedAt,
      },
      { $inc: { count: 1 } },
      { new: true }
    );
    if (updated) return true;
  }

  return false;
};

export const verifyFirebaseIdentity = async (req) => {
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
  const user = await User.findOne({ email });
  if (!user) {
    const error = new Error("User account not found");
    error.status = 401;
    throw error;
  }

  return { decodedToken, user };
};

export const readCookie = (req, name) => {
  const cookies = req.headers.cookie?.split(";") || [];
  const entry = cookies.find((cookie) => cookie.trim().startsWith(`${name}=`));
  return entry ? entry.trim().slice(name.length + 1) : "";
};

const cookieOptions = () => {
  const sameSite =
    process.env.COOKIE_SAME_SITE?.toLowerCase() === "none"
      ? "none"
      : "lax";
  const secure =
    sameSite === "none" ||
    process.env.NODE_ENV === "production" ||
    process.env.COOKIE_SECURE === "true";

  return {
    httpOnly: true,
    secure,
    sameSite,
    path: "/",
  };
};

export const setAuthCookies = (res, deviceToken, sessionToken) => {
  const options = cookieOptions();
  res.cookie(TRUSTED_DEVICE_COOKIE, deviceToken, {
    ...options,
    maxAge: DEVICE_LIFETIME_MS,
  });
  res.cookie(SESSION_COOKIE, sessionToken, {
    ...options,
    maxAge: SESSION_LIFETIME_MS,
  });
};

export const clearSessionCookie = (res) => {
  res.clearCookie(SESSION_COOKIE, cookieOptions());
};

export const clearAuthCookies = (res) => {
  const options = cookieOptions();
  res.clearCookie(TRUSTED_DEVICE_COOKIE, options);
  res.clearCookie(SESSION_COOKIE, options);
};

const parseUserAgent = (userAgent) => {
  const browserPatterns = [
    ["Microsoft Edge", /Edg(?:e|A|iOS)?\/([\d.]+)/],
    ["Opera", /(?:OPR|Opera)\/([\d.]+)/],
    ["Samsung Internet", /SamsungBrowser\/([\d.]+)/],
    ["Google Chrome", /(?:Chrome|CriOS)\/([\d.]+)/],
    ["Mozilla Firefox", /(?:Firefox|FxiOS)\/([\d.]+)/],
    ["Safari", /Version\/([\d.]+).*Safari/],
  ];

  let browser = "Unknown";
  let browserVersion = "";
  for (const [name, pattern] of browserPatterns) {
    const match = userAgent.match(pattern);
    if (match) {
      browser = name;
      browserVersion = match[1];
      break;
    }
  }

  const operatingSystemPatterns = [
    ["iOS", /(?:iPhone|iPad|iPod).*OS ([\d_]+)/],
    ["Android", /Android\s?([\d.]+)?/],
    ["Windows", /Windows NT ([\d.]+)/],
    ["macOS", /Mac OS X ([\d_]+)/],
    ["Chrome OS", /CrOS [^ ]+ ([\d.]+)/],
    ["Linux", /Linux/],
  ];

  let operatingSystem = "Unknown";
  for (const [name, pattern] of operatingSystemPatterns) {
    const match = userAgent.match(pattern);
    if (match) {
      operatingSystem = match[1]
        ? `${name} ${match[1].replace(/_/g, ".")}`
        : name;
      break;
    }
  }

  const device = /iPad|Tablet/i.test(userAgent)
    ? "Tablet"
    : /Mobile|Android|iPhone|iPod/i.test(userAgent)
      ? "Mobile"
      : "Desktop";

  return { browser, browserVersion, operatingSystem, device };
};

export const getClientInformation = (req) => {
  const ipAddress = (req.ip || req.socket.remoteAddress || "").replace(
    /^::ffff:/,
    ""
  );
  const userAgent = req.get("user-agent") || "";

  return {
    ipAddress,
    ...parseUserAgent(userAgent),
    city: null,
    country: null,
  };
};
