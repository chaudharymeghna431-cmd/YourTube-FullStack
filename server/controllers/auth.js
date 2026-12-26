import User from "../Modals/Auth.js";

export const updateprofile = async (req, res) => {
  const { channelname, description } = req.body;

  try {
    const updatedata = await User.findByIdAndUpdate(
      req.user._id,
      {
        $set: {
          channelname,
          description,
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