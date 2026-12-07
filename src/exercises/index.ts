import { PullupAnalyzer } from "./pullup";
import { SquatAnalyzer } from "./squat";
import type { ExerciseAnalyzer, ExerciseId } from "./types";

export interface ExerciseMeta {
  id: ExerciseId;
  name: string;
  cameraTip: string;
  /** Ordered phases of one rep, for the phase tracker UI. */
  phases: ReadonlyArray<{ id: string; label: string }>;
  create: () => ExerciseAnalyzer;
}

export const EXERCISES: Record<ExerciseId, ExerciseMeta> = {
  squat: {
    id: "squat",
    name: "Squat",
    cameraTip:
      "Đặt camera ngang hông, NGHIÊNG 45–90° so với người để đo độ sâu và độ gập thân. Quay CHÍNH DIỆN nếu muốn kiểm tra gối chụm. Cần thấy cả người từ đầu tới bàn chân.",
    phases: [
      { id: "SETUP", label: "Chuẩn bị" },
      { id: "TOP", label: "Đứng" },
      { id: "DESCENT", label: "Hạ xuống" },
      { id: "BOTTOM", label: "Đáy" },
      { id: "ASCENT", label: "Đứng lên" },
    ],
    create: () => new SquatAnalyzer(),
  },
  pullup: {
    id: "pullup",
    name: "Pull-up",
    cameraTip:
      "Đặt camera CHÍNH DIỆN hoặc SAU LƯNG, thấy được thanh xà, hai tay và hông. Quay nghiêng nếu muốn kiểm tra đu người.",
    phases: [
      { id: "SETUP", label: "Chuẩn bị" },
      { id: "HANG", label: "Treo" },
      { id: "PULL", label: "Kéo lên" },
      { id: "TOP", label: "Qua xà" },
      { id: "LOWER", label: "Hạ xuống" },
    ],
    create: () => new PullupAnalyzer(),
  },
};

export type { AnalysisResult, ExerciseAnalyzer, ExerciseId } from "./types";
