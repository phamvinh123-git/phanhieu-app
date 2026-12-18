import { Suspense } from "react";
import { ContentLoader } from "@/components/SplashScreen";
import { KanbanBoard } from "@/components/KanbanBoard";

/** Nhiệm vụ riêng của Ban Giám đốc: việc giao cho từng Phó Giám đốc. */
export default function LeadershipTasksPage() {
  return (
    <Suspense fallback={<ContentLoader />}>
      <KanbanBoard
        level="branch"
        leadership
        title="Nhiệm vụ Ban Giám đốc"
        description="Việc giao riêng cho từng Phó Giám đốc. Bấm vào tên để xem việc của từng đồng chí."
      />
    </Suspense>
  );
}
