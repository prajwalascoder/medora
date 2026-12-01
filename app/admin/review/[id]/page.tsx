import Shell from "../../../ui/shell";
import { ReviewQuestion } from "../../../ui/admin";
import { requireViewer } from "../../../ui/guard";
export default async function Page({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  await requireViewer("admin");
  return (
    <Shell section="admin" role="admin">
      <ReviewQuestion id={(await params).id} />
    </Shell>
  );
}
