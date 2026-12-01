import Shell from "../../ui/shell";
import Results from "../../ui/results";
import { requireViewer } from "../../ui/guard";
export default async function Page({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  await requireViewer("student");
  return (
    <Shell section="mocks" role="student">
      <Results id={(await params).id} />
    </Shell>
  );
}
