import VideoCall from "@/video_call/videoCall";
import type { GetServerSideProps } from "next";

type MeetingInvitePageProps = {
  meetingId: string;
};

const MEETING_ID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export const getServerSideProps: GetServerSideProps<
  MeetingInvitePageProps
> = async ({ params }) => {
  const meetingId = params?.id;
  if (typeof meetingId !== "string" || !MEETING_ID_PATTERN.test(meetingId)) {
    return { notFound: true };
  }

  return { props: { meetingId } };
};

export default function MeetingInvitePage({
  meetingId,
}: MeetingInvitePageProps) {
  return (
    <main className="min-h-screen flex-1 p-4">
      <h1 className="mb-2 text-2xl font-bold">Join the video meeting</h1>
      <p className="mb-4 text-sm text-muted-foreground">
        Enter your display name, connect, enable your microphone or camera, and
        join. The host may need to approve your request.
      </p>
      <VideoCall initialMeetingId={meetingId} />
    </main>
  );
}
