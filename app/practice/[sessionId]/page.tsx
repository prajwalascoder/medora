import {requireViewer} from "../../ui/guard";
import StudyPlayer from "../../study-player";
export default async function Page({params}:{params:Promise<{sessionId:string}>}) {
  await requireViewer("student");
  return <StudyPlayer kind="practice" sessionId={(await params).sessionId}/>;
}
