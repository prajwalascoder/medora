import {requireViewer} from "../../ui/guard";
import StudyPlayer from "../../study-player";
export default async function Page({params}:{params:Promise<{attemptId:string}>}) {
  await requireViewer("student");
  return <StudyPlayer kind="exam" sessionId={(await params).attemptId}/>;
}
