import { requireViewer } from "../../../ui/guard";
import PracticeAnalytics from "../../../ui/practice-analytics";
import Shell from "../../../ui/shell";

export default async function Page({
  params,
}: {
  params: Promise<{ sessionId: string }>;
}) {
  await requireViewer("student");
  return (
    <Shell section="practice-history" role="student">
      <PracticeAnalytics id={(await params).sessionId} />
    </Shell>
  );
}
