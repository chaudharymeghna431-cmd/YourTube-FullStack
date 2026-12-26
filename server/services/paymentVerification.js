export const claimPaymentVerification = ({
  paymentModel,
  paymentId,
  razorpayPaymentId,
  razorpaySignature,
  now = new Date(),
}) => {
  const staleVerification = new Date(now.getTime() - 2 * 60 * 1000);
  return paymentModel.findOneAndUpdate(
    {
      _id: paymentId,
      $or: [
        { paymentStatus: { $in: ["pending", "failed", "cancelled"] } },
        {
          paymentStatus: "verifying",
          verificationStartedAt: { $lte: staleVerification },
        },
        { paymentStatus: "verifying", verificationStartedAt: null },
      ],
    },
    {
      $set: {
        paymentStatus: "verifying",
        verificationStartedAt: now,
        razorpayPaymentId,
        razorpaySignature,
      },
    },
    { new: true }
  );
};
