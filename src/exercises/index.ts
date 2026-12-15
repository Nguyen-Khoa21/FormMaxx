import type { BarPosition, PullupMode, PushupDepth, PushupVariant } from "./config";
import { PullupAnalyzer } from "./pullup";
import { PushupAnalyzer } from "./pushup";
import { SquatAnalyzer } from "./squat";
import type { ExerciseAnalyzer, ExerciseId } from "./types";

/** User-facing options that change how faults are judged. */
export interface ExerciseOptions {
  barPosition: BarPosition;
  pullupMode: PullupMode;
  pushupVariant: PushupVariant;
  pushupDepth: PushupDepth;
}

export const DEFAULT_OPTIONS: ExerciseOptions = { barPosition: "none", pullupMode: "strict", pushupVariant: "standard", pushupDepth: "elbow90" };

export interface ExerciseMeta {
  id: ExerciseId;
  name: string;
  cameraTip: string;
  /** Ordered phases of one rep, for the phase tracker UI. */
  phases: ReadonlyArray<{ id: string; label: string }>;
  create: (opts: ExerciseOptions) => ExerciseAnalyzer;
}

export const EXERCISES: Record<ExerciseId, ExerciseMeta> = {
  squat: {
    id: "squat",
    name: "Squat",
    cameraTip:
      "Quay NGANG (bên cạnh), camera ngang hông, thấy cả người từ đầu tới bàn chân: đo được độ sâu, độ đổ thân, nhấc gót và đứng thẳng ở đỉnh. Quay CHÍNH DIỆN chỉ để sàng lọc gối chụm và lệch trái/phải — từ một camera đây chỉ là cờ cảnh báo, không phải số đo 3D. Quay CHÉO thì không chấm lệch trái/phải hay gối chụm (chân phía xa bị che, so hai bên không tin được).",
    phases: [
      { id: "SETUP", label: "Chuẩn bị" },
      { id: "TOP", label: "Đứng" },
      { id: "DESCENT", label: "Hạ xuống" },
      { id: "BOTTOM", label: "Đáy" },
      { id: "ASCENT", label: "Đứng lên" },
    ],
    create: (opts) => new SquatAnalyzer({ barPosition: opts.barPosition }),
  },
  pullup: {
    id: "pullup",
    name: "Pull-up",
    cameraTip:
      "Quay NGANG (bên cạnh), thấy rõ thanh xà, đầu, tay và hông: đo được cằm qua xà, duỗi tay, đu người và co gối lấy đà. Quay CHÍNH DIỆN hoặc SAU LƯNG chỉ khi muốn kiểm tra kéo lệch tay — quay chéo thì không chấm lệch tay.",
    phases: [
      { id: "SETUP", label: "Chuẩn bị" },
      { id: "HANG", label: "Treo" },
      { id: "PULL", label: "Kéo lên" },
      { id: "TOP", label: "Qua xà" },
      { id: "LOWER", label: "Hạ xuống" },
    ],
    create: (opts) => new PullupAnalyzer({ mode: opts.pullupMode }),
  },
  pushup: {
    id: "pushup",
    name: "Push-up",
    cameraTip:
      "Quay NGANG (bên cạnh), camera đặt sát sàn ngang vai, thấy cả người từ tay tới bàn chân: đo được độ sâu, duỗi tay ở đỉnh, võng/chổng hông, cúi/ngửa đầu và hông bị bỏ lại khi đẩy lên. Quay CHÍNH DIỆN (đầu hướng về camera) chỉ để kiểm tra lệch tay trái/phải. Với mô hình 3D (SAM 3D Body / NLF) quay góc nào cũng được.",
    phases: [
      { id: "SETUP", label: "Chuẩn bị" },
      { id: "TOP", label: "Chống thẳng" },
      { id: "DESCENT", label: "Hạ xuống" },
      { id: "BOTTOM", label: "Đáy" },
      { id: "ASCENT", label: "Đẩy lên" },
    ],
    create: (opts) => new PushupAnalyzer({ variant: opts.pushupVariant, depth: opts.pushupDepth }),
  },
};

export type { BarPosition, PullupMode, PushupDepth, PushupVariant } from "./config";
export type { AnalysisResult, ExerciseAnalyzer, ExerciseId } from "./types";
