
import video from "../Modals/video.js";

export const uploadvideo = async (req, res) => {
  if (req.file === undefined) {
    return res.status(404).json({
      message: "plz upload a mp4 video file only",
    });
  }

  try {
    const isPremium = req.body.isPremium === "true" ||
      req.body.isPremium === true;

    const file = new video({
      videotitle: req.body.videotitle,
      filename: req.file.originalname,
      filepath: req.file.path,
      thumbnail: req.body.thumbnail || "",
      filetype: req.file.mimetype,
      filesize: req.file.size,
      videochanel: req.body.videochanel,
      uploader: req.body.uploader,

      // Subscription access fields
      isPremium,
      requiredPlan: isPremium
        ? req.body.requiredPlan || "Bronze"
        : "Free",
      isPriorityContent:
        req.body.isPriorityContent === "true" ||
        req.body.isPriorityContent === true,
    });

    await file.save();

    return res.status(201).json({
      message: "file uploaded successfully",
      video: file,
    });
  } catch (error) {
    console.error("error:", error);
    return res.status(500).json({
      message: "Something went wrong",
    });
  }
};

export const getallvideo = async (req, res) => {
  try {
    const files = await video.find();

    return res.status(200).send(files);
  } catch (error) {
    console.error("error:", error);
    return res.status(500).json({
      message: "Something went wrong",
    });
  }
};
