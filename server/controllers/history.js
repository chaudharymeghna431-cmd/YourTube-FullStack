import mongoose from "mongoose";
import video from "../Modals/video.js";
import history from "../Modals/history.js";

export const getPlaybackProgress = async (req, res) => {
  const { videoId } = req.params;

  if (!mongoose.Types.ObjectId.isValid(videoId)) {
    return res.status(400).json({ message: "Invalid video ID" });
  }

  try {
    const record = await history
      .findOne({ viewer: req.user._id, videoid: videoId })
      .select("positionSeconds durationSeconds completed");

    return res.status(200).json({
      success: true,
      progress: {
        positionSeconds: record?.positionSeconds || 0,
        durationSeconds: record?.durationSeconds || 0,
        completed: record?.completed || false,
      },
    });
  } catch (error) {
    console.error("Playback progress fetch error:", error);

    return res.status(500).json({
      message: "Unable to fetch playback progress",
    });
  }
};

export const savePlaybackProgress = async (req, res) => {
  const { videoId } = req.params;
  const { positionSeconds, durationSeconds, completed = false } = req.body;

  if (
    !mongoose.Types.ObjectId.isValid(videoId) ||
    typeof positionSeconds !== "number" ||
    !Number.isFinite(positionSeconds) ||
    positionSeconds < 0 ||
    typeof durationSeconds !== "number" ||
    !Number.isFinite(durationSeconds) ||
    durationSeconds <= 0 ||
    typeof completed !== "boolean"
  ) {
    return res.status(400).json({
      message: "Invalid playback progress",
    });
  }

  const filter = { viewer: req.user._id, videoid: videoId };
  const progress = {
    positionSeconds: completed
      ? durationSeconds
      : Math.min(positionSeconds, durationSeconds),
    durationSeconds,
    completed,
    createdAt: new Date(),
  };

  try {
    try {
      await history.findOneAndUpdate(
        filter,
        {
          $set: progress,
          $setOnInsert: {
            viewer: req.user._id,
            videoid: videoId,
          },
        },
        { upsert: true, new: true, runValidators: true }
      );
    } catch (error) {
      if (error.code !== 11000) throw error;

      await history.findOneAndUpdate(
        filter,
        { $set: progress },
        { new: true, runValidators: true }
      );
    }

    return res.status(200).json({
      success: true,
      progress: {
        ...progress,
      },
    });
  } catch (error) {
    console.error("Playback progress save error:", error);

    return res.status(500).json({
      message: "Unable to save playback progress",
    });
  }
};

export const handlehistory = async (req, res) => {
const { userId } = req.body;
const { videoId } = req.params;

try {
if (!userId || !videoId) {
return res.status(400).json({
message: "User ID and Video ID are required",
});
}


await history.findOneAndUpdate(
  {
    viewer: userId,
    videoid: videoId,
  },
  {
    $set: {
      createdAt: new Date(),
    },
    $setOnInsert: {
      viewer: userId,
      videoid: videoId,
    },
  },
  {
    upsert: true,
    new: true,
    runValidators: true,
  }
);

return res.status(200).json({
  history: true,
  message: "Watch history saved or updated",
});

} catch (error) {
console.error("Error saving history:", error);


if (error.code === 11000) {
  return res.status(200).json({
    history: true,
    message: "Watch history already exists",
  });
}

return res.status(500).json({
  message: "Something went wrong",
});


}
};

export const handleview = async (req, res) => {
const { videoId } = req.params;

try {
const updatedVideo = await video.findByIdAndUpdate(
videoId,
{ $inc: { views: 1 } },
{ new: true }
);


if (!updatedVideo) {
  return res.status(404).json({
    message: "Video not found",
  });
}

return res.status(200).json({
  success: true,
  views: updatedVideo.views,
});


} catch (error) {
console.error("View increment error:", error);


return res.status(500).json({
  message: "Something went wrong",
});


}
};

export const getallhistoryVideo = async (req, res) => {
const { userId } = req.params;

try {
const historyvideo = await history
.find({ viewer: userId })
.sort({ createdAt: -1, _id: -1 })
.populate({
path: "videoid",
model: "videofiles",
})
.exec();


return res.status(200).json(historyvideo);


} catch (error) {
console.error("error:", error);


return res.status(500).json({
  message: "Something went wrong",
});


}
};

export const removeHistory = async (req, res) => {
const { historyId } = req.params;

try {
const deletedHistory = await history.findByIdAndDelete(historyId);


if (!deletedHistory) {
  return res.status(404).json({
    message: "History record not found",
  });
}

return res.status(200).json({
  message: "History record removed successfully",
});


} catch (error) {
console.error("Error removing history:", error);


return res.status(500).json({
  message: "Something went wrong",
});

}
};
