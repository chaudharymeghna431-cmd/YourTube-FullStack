import admin from "../config/firebaseAdmin.js";
import mongoose from "mongoose";
import users from "../Modals/Auth.js";

export const login = async (req, res) => {
  try {
    const authHeader = req.headers.authorization;

    if (!authHeader || !authHeader.startsWith("Bearer ")) {
      return res.status(401).json({
        message: "Authentication token required",
      });
    }

    const token = authHeader.split(" ")[1];

const decodedToken = await admin.verifyIdToken(token);
    if (!decodedToken.email) {
      return res.status(401).json({
        message: "Verified email not found",
      });
    }

    const normalizedEmail = decodedToken.email.trim().toLowerCase();

    let existingUser = await users.findOne({
      email: normalizedEmail,
    });

    if (existingUser) {
      return res.status(200).json({
        result: existingUser,
      });
    }

    const newUser = await users.create({
      email: normalizedEmail,
      name: decodedToken.name || "",
      image: decodedToken.picture || "",
    });

    return res.status(201).json({
      result: newUser,
    });

  } catch (error) {
   console.error("Login error:", error.code, error.message);

return res.status(401).json({
  message: "Authentication failed",
  error: error.code || error.message,
});
  }
};

export const updateprofile = async (req, res) => {
  const { id: _id } = req.params;
  const { channelname, description } = req.body;

  if (!mongoose.Types.ObjectId.isValid(_id)) {
    return res.status(500).json({
      message: "User unavailable...",
    });
  }

  try {
    const updatedata = await users.findByIdAndUpdate(
      _id,
      {
        $set: {
          channelname: channelname,
          description: description,
        },
      },
      { new: true }
    );

    return res.status(201).json(updatedata);

  } catch (error) {
    console.error(error);

    return res.status(500).json({
      message: "Something went wrong",
    });
  }
};