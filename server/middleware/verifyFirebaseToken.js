import admin from "../config/firebaseAdmin.js";
import User from "../Modals/Auth.js";

const verifyFirebaseToken = async (req, res, next) => {
  try {
    const authHeader = req.headers.authorization;

    if (!authHeader || !authHeader.startsWith("Bearer ")) {
      return res.status(401).json({
        success: false,
        message: "Authentication token required",
      });
    }

    const token = authHeader.split(" ")[1];

    // Verify Firebase ID token
    const decodedToken = await admin.verifyIdToken(token);

    if (!decodedToken.email) {
      return res.status(401).json({
        success: false,
        message: "Verified email not found",
      });
    }

    const normalizedEmail = decodedToken.email.trim().toLowerCase();

    const user = await User.findOne({
      email: normalizedEmail,
    });

    if (!user) {
      return res.status(401).json({
        success: false,
        message: "User account not found",
      });
    }

    req.user = user;
    req.firebaseUser = decodedToken;

    next();

  } catch (error) {
    console.error(
      "Firebase authentication error:",
      error.code,
      error.message
    );

    return res.status(401).json({
      success: false,
      message: "Invalid or expired authentication token",
    });
  }
};

export default verifyFirebaseToken;