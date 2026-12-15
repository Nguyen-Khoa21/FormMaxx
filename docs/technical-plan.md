# FormMaxx — Kế hoạch kỹ thuật cho độ chính xác tối đa

> Tài liệu thiết kế, chưa phải code. Căn cứ: báo cáo nghiên cứu [`reports/Check form tập gym chính xác.md`](../reports/Check%20form%20t%E1%BA%ADp%20gym%20ch%C3%ADnh%20x%C3%A1c.md) và code hiện tại (`src/`).
> Các con số đánh dấu **[đề xuất]** là điểm khởi đầu, phải được hiệu chỉnh lại bằng bộ đánh giá ở §8. Chúng không phải kết quả nghiên cứu.

---

## 0. Mục tiêu và cách đo "chính xác"

### 0.1 Định nghĩa thành công

"Chính xác như PT thật" được đo bằng **mức đồng thuận máy–người so với mức đồng thuận người–người** trên cùng một tập video. Không đo bằng accuracy tuyệt đối, vì chính chuyên gia cũng chỉ đồng thuận ở mức κ ≈ 0,5–0,8.

| Chỉ số | Áp dụng cho | Mục tiêu |
|---|---|---|
| Precision / Recall / F1 theo **từng lỗi** | Mọi lỗi | Lỗi thô (độ sâu, khóa khớp, cằm qua xà, kipping): F1 ≥ 0,90 **[đề xuất]** |
| Cohen's/Fleiss' κ (máy vs đồng thuận người) | Mọi lỗi | κ máy ≥ trung vị κ giữa từng cặp người chấm |
| Coverage–accuracy | Lỗi có trạng thái `uncertain` | Báo cáo độ chính xác ở các mức coverage 80/90/100% |
| Sai số góc khớp (MAE, °) so với tham chiếu | Gập gối, gập hông, góc thân, góc xương chày | ≤ 5° ở mặt phẳng dọc **[đề xuất, theo ngưỡng lâm sàng ≤5°]** |
| Đếm rep | Squat, pull-up | Sai lệch 0 trên ≥ 95% số set **[đề xuất]** |

### 0.2 Ba nguyên tắc thiết kế

1. **Định nghĩa trước, mô hình sau.** Mỗi lỗi có định nghĩa đo được, góc máy hợp lệ và độ chính xác cần thiết (bảng ở §3). Sai định nghĩa thì mô hình tốt đến đâu cũng vô ích.
2. **Biết từ chối kết luận.** Mỗi lỗi trả về `pass | fail | uncertain`. Không chấm một lỗi khi góc máy sai, khớp bị che, hoặc giá trị đo nằm sát ngưỡng.
3. **Một nguồn sự thật cho luật.** Analyzer TypeScript trong `src/exercises` là nơi duy nhất chứa logic chấm lỗi. Đường phân tích trong trình duyệt và đường server cùng đưa dữ liệu vào đó. Server chỉ sinh ra dữ liệu pose tốt hơn.

---

## 1. Kiến trúc tổng thể

```
                         ┌──────────────── Trình duyệt ────────────────────────────────┐
                         │                                                             │
                         │                                  ┌─► Analyzer TS ─► UI     │
 Video tải lên ─┬──────► │ "Accurate local": heavy, mọi khung┘     (squat/pullup)       │
                │        │                                  ▲                          │
                │        └──────────────────────────────────┼──────────────────────────┘
                │                                           │ PoseSequence (JSON, schema v2)
                │        ┌──────────── Server GPU (offline) ┴──────────────────────────┐
                └──────► │ decode ─► detect+track ─► 2D kp ─► SAM 3D Body ─► làm mượt  │
                         │        ─► fit sinh cơ học (OpenSim/SKEL) ─► map về 33 điểm   │
                         │        ─► angles + điểm bề mặt + trọng lực/sàn + chất lượng   │
                         └─────────────────────────────────────────────────────────────┘
```

Ban đầu có ba chế độ; chế độ `live` (webcam) đã bỏ vì không đủ chính xác. Giao diện nên hiển thị kết quả của các chế độ song song để thấy chênh lệch.

| Chế độ | Nguồn | Engine | Mục đích |
|---|---|---|---|
| ~~`live`~~ | ~~Webcam~~ | **Đã bỏ** (12/2026): không đạt độ chính xác cần thiết | — |
| `local-accurate` | Video tải lên | MediaPipe heavy, **mọi khung**, làm mượt hai chiều | Dùng được ngay, không cần server (P0) |
| `server-accurate` | Video tải lên | Pipeline GPU ở §5–§6 | Độ chính xác cao nhất (P1–P2) |

---

## 2. Hợp đồng dữ liệu: `PoseFrame` v2 và `PoseSequence`

`PoseFrame` hiện có (`src/pose/types.ts`) được **mở rộng có tương thích ngược**. Mọi trường mới đều là tùy chọn, nên analyzer và tests hiện có vẫn chạy.

```ts
// src/pose/types.ts — bổ sung
export interface PoseFrame {
  image: Landmark[];            // 33 điểm, topology BlazePose (giữ nguyên)
  world: Landmark[];            // m, gốc giữa hông, y hướng xuống (giữ nguyên)
  timestamp: number;            // ms — PHẢI là thời gian video với nguồn file (xem §4.3)
  aspect: number;

  // ---- mới, tùy chọn ----
  frameIndex?: number;
  /** Góc khớp sinh cơ học (độ) từ fit OpenSim/SKEL. Analyzer ưu tiên dùng nếu có. */
  angles?: Partial<Record<JointAngleKey, number>>;
  /** Độ tin cậy 0..1 của từng góc (từ fit residual + visibility). */
  angleConfidence?: Partial<Record<JointAngleKey, number>>;
  /** Điểm bề mặt cơ thể lấy từ mesh, tọa độ ảnh chuẩn hóa. */
  surface?: Partial<Record<SurfacePointKey, { x: number; y: number }>>;
  /** Phương trọng lực trong hệ `world` (vector đơn vị). Không có = giả định trục y. */
  gravity?: { x: number; y: number; z: number };
  /** Vị trí gốc chậu trong hệ toàn cục cố định của video (m), để đo dao động/quỹ đạo. */
  pelvisGlobal?: { x: number; y: number; z: number };
  /** Bàn chân nào đang chạm sàn (fit ước lượng). */
  contact?: { leftFoot: boolean; rightFoot: boolean };
  source?: "mediapipe-live" | "mediapipe-heavy" | "server-v1";
}

export type JointAngleKey =
  | "hipFlexL" | "hipFlexR" | "hipAddL" | "hipAddR" | "hipRotL" | "hipRotR"
  | "kneeFlexL" | "kneeFlexR"
  | "ankleDorsiL" | "ankleDorsiR"
  | "lumbarFlex" | "trunkFromVertical" | "shankFromVerticalL" | "shankFromVerticalR"
  | "elbowFlexL" | "elbowFlexR" | "shoulderFlexL" | "shoulderFlexR" | "shoulderElevL" | "shoulderElevR";

export type SurfacePointKey = "hipCreaseL" | "hipCreaseR" | "kneeTopL" | "kneeTopR" | "chin" | "headTop";

export interface PoseSequence {
  version: 2;
  video: { width: number; height: number; fps: number; durationMs: number; rotation: 0 | 90 | 180 | 270 };
  camera?: { focalPx?: number; static: boolean; heightM?: number; pitchDeg?: number };
  subject?: { heightM?: number; trackId: number };
  /** Đường xà (pull-up) do người dùng đánh dấu hoặc phát hiện, tọa độ ảnh chuẩn hóa. */
  bar?: { a: { x: number; y: number }; b: { x: number; y: number }; source: "user" | "detected" };
  frames: (PoseFrame | null)[];   // một phần tử cho MỖI khung video, null = không có người
  quality: { frameValidRatio: number; meanVisibility: number; warnings: string[] };
  pipeline: { name: string; version: string; models: Record<string, string> };
}
```

**Quy ước góc.** Góc gập dùng 0° = duỗi thẳng, theo quy ước lâm sàng/ISB. Analyzer hiện dùng góc trong, với 180° = thẳng. Thêm helper `kneeInner = 180 − kneeFlex` trong một module chuyển đổi duy nhất. Không trộn hai quy ước trong config.

**Topology 33 điểm.** Server phải ánh xạ đầu ra về đúng chỉ số trong `src/pose/landmarks.ts`. Với các điểm không có trong khung xương của mô hình (mắt, tai, miệng, gót, ngón chân), lấy từ **đỉnh mesh cố định** hoặc từ model 2D whole-body. Ánh xạ này phải xác định một lần và có test.

---

## 3. Định nghĩa lỗi: "hợp đồng" chấm form (phải làm ở P0)

### 3.1 Kiểu kết quả mới

```ts
// src/exercises/types.ts — bổ sung
export type VerdictStatus = "pass" | "fail" | "uncertain" | "not_applicable";

export interface FaultVerdict {
  fault: FaultDef;          // id, label, cue, severity
  status: VerdictStatus;
  /** 0..1, xác suất "fail". Ở P0 là hàm của khoảng cách tới ngưỡng; ở P3 là xác suất đã hiệu chuẩn. */
  confidence: number;
  measured?: number;        // giá trị đo (vd. độ sâu, độ lệch thân–xương chày)
  threshold?: number;
  reason?: "wrong_view" | "occluded" | "near_threshold" | "low_quality" | "mode_disabled";
}

export interface RepRecord {
  // ... giữ trường cũ, `faults` = các verdict có status "fail"
  verdicts: FaultVerdict[];
}
```

Quy tắc `uncertain` ở P0 gồm ba điều kiện. (a) Góc máy hiện tại không thuộc danh sách góc hợp lệ của lỗi. (b) Visibility trung bình của các khớp liên quan thấp hơn `minVisibility` của lỗi đó. (c) `|measured − threshold| < uncertaintyBand` **[đề xuất: band = 1,5 × sai số dự kiến của phép đo]**.

### 3.2 Squat

| ID | Định nghĩa đo | Góc máy hợp lệ | Ngưỡng ban đầu | Mức | Thay đổi so với code hiện tại |
|---|---|---|---|---|---|
| `squat.shallow` | **Bên (side):** tâm hông (hoặc `surface.hipCreaseX`) thấp hơn tâm gối (hoặc `surface.kneeTopX`) theo phương trọng lực tại đáy rep. **Trước/chéo:** gập gối ≥ ngưỡng, có biên an toàn | side (chính); front/oblique chỉ là dự phòng | Bên: hông thấp hơn gối ≥ 0; band ±3% chiều dài đùi. Dự phòng: gập gối ≥ 100°, band ±10° (cả dải 90–110° của "đùi song song" là `uncertain`) **[đề xuất]** | error | Hiện là `knee ≤ 100° OR hipBelowKnee`. Nhánh OR theo góc gối 100° (≈ gập 80°) quá dễ dãi. Đổi thành: ở góc side, hông–gối là tiêu chí quyết định; ở góc khác chỉ dùng góc gối, và vùng sát ngưỡng trả về `uncertain` |
| `squat.no_lockout` (mới) | Giữa hai rep, gập gối và gập hông chưa về gần 0 | side, oblique | Gập gối ≤ 15°, gập hông ≤ 20°, band ±5° **[đề xuất]** | warn | Thêm mới. Chấm khi rep sau bắt đầu, hoặc sau khi đứng yên 600 ms ở đỉnh. Ngưỡng kết thúc rep hạ từ 160° xuống 155° (góc trong) để một lần đứng chưa thẳng vẫn khép được rep |
| `squat.torso_lean` | `trunkFromVertical − shankFromVertical` (độ thân đổ hơn xương chày). FMS: thân song song xương chày hoặc thẳng hơn = tốt | side, oblique | > 15° **[đề xuất]**; `barPosition: "high" \| "low"` cộng thêm +10° cho low-bar **[đề xuất]** | warn | Hiện dùng `maxTorsoLean: 45` là góc tuyệt đối so với trục y của world landmarks. Đổi sang hiệu số thân–xương chày, và lấy phương thẳng đứng theo `gravity` nếu có |
| `squat.heel_lift` | Gót nâng so với lúc đứng, tính theo chiều dài xương chày | side | Giữ `heelLiftDelta: 0.06` để hiệu chỉnh | warn | Giữ, thêm `uncertain` khi visibility của gót/mũi chân thấp |
| `squat.knee_valgus` | **Cờ sàng lọc 2D:** FPPA từng chân (góc hông–gối–cổ chân trên ảnh trước), so với lúc đứng; giữ thêm tỷ lệ độ rộng gối/cổ chân làm tín hiệu phụ | **front** | FPPA tăng ≥ 10° so với lúc đứng **[theo ngưỡng nghiên cứu]** | warn (không phải error) | Đổi nhãn thành "Có dấu hiệu gối chụm". **Không** hiển thị con số "độ valgus". Hạ từ error xuống warn, vì sai số 2D (6–9°) xấp xỉ chính ngưỡng |
| `squat.asymmetry` | Chênh lệch gập gối trái/phải ở đáy và độ dịch ngang của chậu | front | Giữ `asymmetryDeg: 15` | warn | Giữ |
| ~~gối vượt mũi chân~~ | **Không phải lỗi**, không được thêm | — | — | — | — |
| `squat.butt_wink` | **Không chấm.** Mắt người không thấy dưới 34°, trong khi mức bình thường là 9–28° | — | — | — | Chỉ có thể hiển thị `lumbarFlex` ở chế độ debug, khi có dữ liệu server |

### 3.3 Pull-up

Thêm cấu hình `mode: "strict" | "kipping"` vào `PULLUP_CONFIG`. Mặc định là `strict`.

| ID | Định nghĩa đo | Góc máy hợp lệ | Ngưỡng ban đầu | Mức | Thay đổi |
|---|---|---|---|---|---|
| `pullup.chin_not_over` | Điểm cằm (`surface.chin` hoặc ước lượng từ miệng/mũi) cao hơn **đường xà** tại đỉnh rep | **side** (chính), front | Margin 0; band ±1,5% chiều cao ảnh **[đề xuất]** | error | Đường xà lấy từ `PoseSequence.bar` (người dùng kéo để đánh dấu). Chỉ khi không có mới dùng trung bình cổ tay như hiện nay, và khi đó hạ confidence |
| `pullup.no_lockout` | Gập khuỷu ở đáy ≤ ngưỡng | side, front | Gập khuỷu ≤ 25° (≈ góc trong 155°) **[đề xuất]** | error | Giữ logic hiện tại, thêm `uncertain` khi visibility của cổ tay thấp (bị xà che) |
| `pullup.kip` | Gập hông nhỏ nhất trong rep + gập gối, có tạo đà | side | Giữ `minHipAngle: 140` | strict: error / kipping: n/a | Phụ thuộc `mode` |
| `pullup.swing` | Biên độ dao động ngang của `pelvisGlobal` (m) hoặc của hông trên ảnh theo chiều dài thân | side | Giữ `maxHipSwing: 0.5` (thân) | strict: warn / kipping: n/a | Dùng mét khi có dữ liệu server |
| `pullup.asymmetry` | Chênh lệch gập khuỷu trái/phải trong pha kéo | front/back | Giữ 20° | warn | Chỉ chấm từ trước hoặc sau |
| Nhún vai, khuỷu mở, tốc độ hạ | Chưa có định nghĩa số | — | — | info | **Không chấm ở P0–P2.** Chỉ xem xét lại ở P3 khi đã có dữ liệu có nhãn |

**Sửa gợi ý góc máy** (`src/exercises/index.ts:33`): khuyến nghị quay **nghiêng/bên cạnh**, thấy rõ thanh xà, đầu và hông. Góc trước/sau chỉ dùng khi muốn kiểm tra lệch tay.

### 3.4 Push-up

Nguồn: `research_notes/Check form tập gym chính xác/expert_criteria_pushup.md`. Thêm vào `PUSHUP_CONFIG` hai tùy chọn người dùng chọn:
- `variant: "standard" | "knee" | "incline"`. Mặc định `standard`. Với `knee`, đường thân là vai → hông → **gối** thay cho vai → hông → cổ chân.
- `depth: "elbow90" | "chest"`. Mặc định `elbow90` (APFT/Air Force/FitnessGram: cánh tay trên ít nhất song song mặt sàn). `chest` là chuẩn chặt (CSEP: cằm chạm thảm; AFT: ngực chạm sàn).

**Hệ quy chiếu cơ thể.** Không có khung đứng thẳng và không phát hiện được mặt sàn, nên mọi phép đo dùng chính cơ thể: hai tay là điểm tựa. **Đường thân** = vai → cổ chân (`knee`: vai → gối). **Trục "xuống"** = vuông góc với đường thân, hướng về phía cổ tay. **Đường sàn** = cổ tay → mũi chân (`knee`: cổ tay → gối). Các phép đo này không cần trọng lực hay hướng camera. Vì vậy chúng dùng được ở góc bên với MediaPipe và ở **mọi góc** với model 3D (`scene.bodyModel`, giống pull-up). Lỗi "mặt phẳng dọc" dưới đây = side với MediaPipe, mọi góc với 3D.

**Độ nghiêng camera** lấy từ đường sàn chứ không từ khung đứng thẳng. Ở góc bên, dùng đường cổ tay → mũi chân (hoặc → gối). Ở góc trước, dùng đường nối hai cổ tay. Cả hai nằm ngang khi camera thẳng. Với `incline` ở góc bên thì không sửa nghiêng, và `ClipContext` ghi lại điều đó. Cần thêm callback `level` vào `baseContext`/`estimateRoll`, bên cạnh `upright`.

**Đếm rep.** Máy trạng thái SETUP → TOP → DESCENT → BOTTOM → ASCENT → TOP theo gập khuỷu. Một rep **phải kèm vai hạ về phía tay**, giống bài học `pullStartRise` của pull-up: chỉ dựa vào góc khuỷu thì sinh rep ma. Rep nông vẫn được đếm và bị gắn lỗi (giống squat). Chỉ rep có gập khuỷu lớn nhất < 50° (góc trong > 130°) **[đề xuất]** mới là rep dở, không đếm.

**Cảnh báo biến thể.** `prepare()` so tư thế với `variant` người dùng chọn. Gối sát mức sàn trong khi chọn `standard` → gợi ý "chống gối". Tay cao rõ rệt hơn chân → gợi ý "chống tay lên ghế". Kết quả lưu ở `ClipContext.variantWarning` và hiện trên UI. Cảnh báo này **không** đổi verdict.

| ID | Định nghĩa đo | Góc máy hợp lệ (MediaPipe / 3D) | Ngưỡng ban đầu | Mức | Ghi chú |
|---|---|---|---|---|---|
| `pushup.shallow` | **`elbow90`, `standard`/`knee`:** tại đáy rep, khuỷu ngang hoặc cao hơn vai so với đường sàn (cánh tay trên ≥ song song sàn). Đây là tiêu chí quyết định. Dự phòng (góc khác, hoặc `incline`): gập khuỷu ≥ ngưỡng. **`chest`:** độ cao của vai so với mức cổ tay theo trục "xuống", tính theo chiều dài cánh tay trên | `elbow90`: side / mọi góc; dự phòng gập khuỷu: side, front, oblique. `chest`: side / mọi góc | Cánh tay trên so với đường sàn ≥ 0°, band ±6°. Dự phòng: gập khuỷu ≥ 90°, band ±8°. `chest`: vai cách mức tay ≤ 0,40 cánh tay trên, band ±0,10 **[đề xuất]** | error | Ở đáy, gập khuỷu thật là 98–130°, nên 90° là mức tối thiểu. Với `incline`, "chạm ghế" = vai xuống tới mức tay, nên `chest` vẫn dùng được |
| `pushup.no_lockout` | Gập khuỷu còn lại ở đỉnh, giữa hai rep | side, front, oblique / mọi góc | Gập khuỷu ≤ 20° (≈ góc trong 160°), band ±5° **[đề xuất]** | error | Chấm sau rep: khi rep sau bắt đầu, hoặc sau khi giữ yên ở đỉnh 600 ms (mẫu `PendingLockout` của squat). Pull-up dùng 25°. Push-up tay ở trước thân nên bắt đầu chặt hơn và **phải kiểm trên clip thật** |
| `pushup.hip_sag` | Hông lệch khỏi đường thân về phía sàn, tính theo chiều dài thân (vai–hông). Lấy giá trị lớn nhất duy trì được (`SustainedMax`) trong rep | Mặt phẳng dọc | 0,10 thân (≈ gập hông 9°), band ±0,03 **[đề xuất]** | error | Không có nghiên cứu nào cho số đo. Sai số pose (~5 cm) xấp xỉ ngưỡng, nên band rộng. Sag là lỗi an toàn (ưỡn thắt lưng khi chịu tải) |
| `pushup.hip_pike` | Hông lệch khỏi đường thân về phía ngược sàn | Mặt phẳng dọc | 0,15 thân, band ±0,04 **[đề xuất]** | warn | Pike làm rep dễ hơn, không nguy hiểm, nên là warn |
| `pushup.head` | Góc của tai so với đường thân kéo dài (hông → vai → tai). Có dấu: về phía sàn = cúi đầu, ngược lại = ngửa cổ | Mặt phẳng dọc | \|góc\| ≤ 25°, band ±10° **[đề xuất]** | warn | AFT phạt ngửa cổ; FitAQA phạt đầu chúi về sàn. Không có số. Điểm tai của MediaPipe nhiễu, nên ngưỡng rộng |
| `pushup.hip_lag` | "Worm": trong nửa đầu pha đẩy lên, độ võng hông tăng so với lúc ở đáy (ngực lên trước, hông lên sau) | Mặt phẳng dọc | Tăng ≥ 0,06 thân, band ±0,03 **[đề xuất]** | warn | FMS (Cook 2001): "no lag in the lumbar spine". AFT: nâng ngực khi hông còn ở dưới. Khác với `hip_sag` (võng tĩnh) |
| `pushup.asymmetry` | Chênh lệch gập khuỷu trái/phải trong rep, sau khi trừ độ lệch ổn định đọc được ở đỉnh (cách `maxHangOffset` của pull-up) | **front** / mọi góc đến giới hạn yaw (như `maxAsymmetryYaw` của pull-up) | 20°, band ±5° **[đề xuất]** | warn | QEVD có nhãn "side to side". Lực trái/phải ở người khỏe lệch < 10%. Không có ngưỡng động học. Từ góc bên, tay phía xa bị che nên không chấm |
| Khuỷu mở rộng, độ rộng tay, tốc độ | Chưa có định nghĩa số đủ tin cậy từ một camera | — | — | — | **Không chấm.** Người dùng đã chọn không làm khuỷu mở. Chỉ xem xét lại khi có dữ liệu có nhãn |

**Gợi ý góc máy:** quay **từ bên cạnh, camera đặt thấp ngang sàn**, thấy rõ cổ tay, vai, hông và cổ chân. Với model 3D thì góc nào cũng được. Góc trước chỉ dùng khi muốn kiểm tra lệch tay.

**Độ tin cậy:** người chấm bất đồng nhiều với tiêu chí 90° (inter-rater 0,36–0,56 trên video), và MediaPipe chỉ đưa 43% góc khớp push-up vào trong 5°. Vì vậy mọi ngưỡng ở trên là **[đề xuất]** và sẽ chỉnh bằng `npm run eval` trên clip có nhãn của người dùng, không chỉnh theo một video lẻ.

**Trạng thái.** Đã có: `src/exercises/pushup.ts` (+ `pushupGeometry.ts`), chọn biến thể và kiểu độ sâu trong app, cảnh báo khi clip trông như biến thể khác, cân camera nghiêng theo đường sàn (tay → mũi chân), unit test trên tư thế tổng hợp (`pushup.test.ts`: mọi lỗi × pass/fail/uncertain/not_applicable, 3D mọi góc, camera nghiêng, nhiễu, bị che ở đáy). Còn lại: quay + gán nhãn clip push-up thật, `npm run eval` cho MediaPipe và các model 3D, chỉnh các ngưỡng **[đề xuất]** theo dữ liệu.

---

## 4. Đầu vào, giao thức quay và kiểm soát chất lượng

### 4.1 Nhận diện góc máy

Hàm `classifyView(frame)` hiện chỉ có trong squat và chỉ dựa vào tỷ lệ độ rộng vai trên chiều dài thân. Cần nâng cấp thành module dùng chung:
- Trả về `front | back | side | oblique` cùng độ tin cậy. Tính từ tỷ lệ vai/hông và từ độ chênh z giữa hai vai trong `world`. Có `pelvis yaw` từ server thì dùng giá trị này.
- Làm mượt kết quả theo cả set, không đổi theo từng khung. Một set chỉ có một góc máy.
- Mỗi lỗi khai báo `validViews`. Nếu góc máy không hợp lệ, lỗi đó trả về `not_applicable` kèm gợi ý quay lại.

### 4.2 Kiểm tra trước khi phân tích (video tải lên)

| Kiểm tra | Ngưỡng **[đề xuất]** | Hành động khi trượt |
|---|---|---|
| Toàn thân trong khung (đầu → bàn chân, hoặc xà → bàn chân) | ≥ 90% số khung | Cảnh báo, nhưng vẫn phân tích |
| Độ phân giải | Cạnh ngắn ≥ 720 px | Cảnh báo |
| FPS | ≥ 24 | Cảnh báo; < 15 thì từ chối chấm các lỗi động |
| Camera đứng yên | Phần nền dịch chuyển nhỏ | Nếu cầm tay, tắt các phép đo theo mét |
| Một người duy nhất / có gương | Track chính chiếm ≥ 80% số khung | Cho người dùng chọn người |
| Góc máy so với lỗi cần chấm | §4.1 | Báo trước những lỗi sẽ không được chấm |

### 4.3 Sửa thời gian và bỏ sót khung (lỗi hiện có, sửa ở P0)

- `usePoseLoop` đang lấy `ts = performance.now()`. Với video tải lên, thời gian như vậy phụ thuộc tốc độ phát và hiệu năng máy: phát 0.25× thì `durationMs` của rep dài gấp 4. **Sửa:** với nguồn file, dùng `video.currentTime * 1000` cho `PoseFrame.timestamp`, và chỉ giữ một bộ đếm tăng dần riêng để đưa vào MediaPipe (MediaPipe yêu cầu timestamp tăng nghiêm ngặt).
- Khi người dùng tua (seek), cần reset hoặc đánh dấu gián đoạn trong analyzer để không ghép hai đoạn thành một rep.
- Vòng lặp rAF bỏ qua khung khi model chậm hơn video. **Chế độ `local-accurate`:** duyệt video theo từng khung (`requestVideoFrameCallback` cộng tua từng khung, hoặc giải mã bằng WebCodecs). Chạy model `heavy` trên **mọi** khung để tạo `PoseSequence`, rồi đưa qua analyzer offline. Tự phát hiện FPS từ metadata, thay cho giá trị bước khung cứng `1/30` trong `PlaybackControls.tsx`.

### 4.4 Đánh dấu xà (pull-up)

Thêm công cụ trong UI: người dùng kéo hai điểm trên một khung để đánh dấu thanh xà, rồi lưu vào `PoseSequence.bar`. Lý do: cả BlazePose lẫn SAM 3D Body đều không mô hình hóa xà. Có thể bổ sung tự phát hiện xà sau này: tìm đường thẳng ngang gần cổ tay khi treo, nhưng người dùng phải xác nhận.

### 4.5 Thông tin người tập (tùy chọn)

Thông tin người tập gồm chiều cao (m), kiểu đặt tạ (high/low/không tạ) và chế độ pull-up (strict/kipping). Chiều cao dùng để cố định tỷ lệ cơ thể khi fit sinh cơ học; OpenCap Monocular cũng giả định biết chiều cao.

---

## 5. Pipeline offline trên server GPU

### 5.1 Hạ tầng

| Thành phần | Lựa chọn | Ghi chú |
|---|---|---|
| API | Python 3.11, FastAPI | `POST /v1/analyses` nhận multipart gồm video và metadata (exercise, heightM, barPosition, mode, bar), trả về `{ id }`. `GET /v1/analyses/{id}` trả trạng thái/tiến độ. `GET /v1/analyses/{id}/sequence` trả `PoseSequence` |
| Hàng đợi | Một worker GPU, hàng đợi đơn giản (Redis + RQ/Arq) | Mỗi job ~4–6 phút cho 60 giây video (SAM 3D Body ≈ 8,5 fps trên RTX 4070 Ti SUPER) |
| GPU | ≥ 24 GB VRAM **[đề xuất]** | Backbone ViT-H/DINOv3-H+ của SAM 3D Body |
| Lưu trữ | Lưu video gốc + mọi kết quả trung gian (bbox, kp2D, tham số mesh, kết quả fit) | Để debug và tái lập. **Cần chính sách xóa video**, vì đây là dữ liệu hình ảnh người thật |
| Phiên bản | `pipeline.version` + hash của từng model | Mọi kết quả đánh giá ở §8 phải gắn với một phiên bản |

### 5.2 Các bước

| # | Bước | Lựa chọn chính | Lựa chọn thay thế | Đầu ra |
|---|---|---|---|---|
| 1 | Giải mã | ffmpeg, giữ **mọi khung**, chuẩn hóa xoay (rotation metadata), chuyển VFR → CFR theo timestamp gốc | — | Khung RGB + timestamp |
| 2 | Phát hiện + theo dõi người | Detector người (họ ViTDet/YOLO) + ByteTrack | — | Track chính (người tập), loại ảnh trong gương |
| 3 | Keypoint 2D (prompt + ràng buộc chiếu) | Model whole-body mạnh (ViTPose-H / RTMW / Sapiens), có điểm mặt, bàn tay, bàn chân | MediaPipe heavy (baseline) | kp2D + confidence mỗi khung |
| 4 | Mesh 3D theo từng khung | **SAM 3D Body** (sau khi rà giấy phép §10) | NLF-L (chỉ cho benchmark nội bộ, weights phi thương mại); FAB khi có code | Tham số MHR / SMPL, khớp 3D, đỉnh mesh, camera |
| 5 | Làm mượt theo thời gian | Lọc zero-phase (Butterworth hai chiều) trên tham số khớp; cắt tần **[đề xuất 6–8 Hz, hiệu chỉnh theo §8]** | Tối ưu mượt trong bước 6 | Chuỗi pose mượt |
| 6 | Fit sinh cơ học | §6 | — | Góc khớp có giới hạn, chiều dài xương cố định |
| 7 | Trọng lực, sàn, camera | Camera cố định: ước lượng mặt sàn từ các khung bàn chân chạm sàn (squat), hoặc từ chuỗi khung treo (pull-up: thân thẳng đứng khi treo yên) | — | `gravity`, `camera.pitchDeg`, `pelvisGlobal` |
| 8 | Ánh xạ và xuất | Map về 33 điểm BlazePose; điểm bề mặt `hipCrease`/`kneeTop`/`chin` từ đỉnh mesh cố định; điền `angles` và `angleConfidence` | — | `PoseSequence` v2 |
| 9 | Chất lượng | Tỷ lệ khung hợp lệ, residual chiếu lại theo khớp, cảnh báo | — | `quality` |

---

## 6. Fit sinh cơ học (độ chính xác góc khớp)

Theo công thức OpenCap Monocular, đã được thẩm định trên squat: một camera đạt **4,8° MAE**, giảm 48% sai số xoay so với WHAM + IK thuần. Khác biệt duy nhất là thay front-end WHAM bằng SAM 3D Body.

**Mô hình xương:** OpenSim full-body hoặc SKEL, với giới hạn khớp giải phẫu và chiều dài đoạn chi **cố định trong cả video**, được scale theo chiều cao người tập. Nếu OpenCap Monocular công bố code thì tái sử dụng; nếu không, tự triển khai theo mô tả trong bài báo.

**Hàm mục tiêu**, tối ưu trên cả chuỗi:

```
E = w_2d   · Σ conf_j · ‖π(J_j(q_t)) − kp2D_j,t‖²     (chiếu lại 2D, theo trọng số độ tin cậy)
  + w_3d   · Σ ‖J_j(q_t) − J^HMR_j,t‖²                (bám mesh 3D từ bước 4)
  + w_lim  · Σ penalty(q_t ngoài giới hạn khớp)
  + w_vel  · Σ ‖q̈_t‖²                                  (mượt gia tốc)
  + w_foot · Σ contact_t · ‖v_foot,t‖²                  (squat: bàn chân không trượt)
  + w_floor· Σ max(0, −h_foot,t)²                       (không xuyên sàn)
  + w_hang · Σ hang_t · ‖hand_t − bar‖²                 (pull-up: tay cố định trên đường xà)
```

- **Squat:** bật `w_foot`, `w_floor`; tắt `w_hang`.
- **Pull-up:** tắt `w_foot`, `w_floor` (không chạm sàn, các prior của WHAM/GVHMR không còn đúng); bật `w_hang` khi có `bar`. Đây là phần **chưa có ai thẩm định**, nên phải đo ở §8.
- Góc xuất theo quy ước ISB. Phương thẳng đứng lấy từ `gravity`, không lấy từ trục ảnh.
- `angleConfidence` được suy ra từ residual chiếu lại cộng visibility 2D của các khớp liên quan.

**Giới hạn đã biết** (ghi vào UI, không giấu): xoay ngang hông/gối (~9°+) và cột sống không đáng tin từ một camera; valgus chỉ là cờ sàng lọc; góc vai/khuỷu khi tay qua đầu có sai số trên 10°.

---

## 7. Tầng quyết định lỗi

### 7.1 P0–P2: luật hình học (nâng cấp analyzer hiện tại)

- Analyzer đọc `frame.angles` khi có, và quay về tính từ `world` landmarks khi không có, thông qua một hàm duy nhất `getAngle(frame, key)` trong `src/geometry/`.
- Mỗi lỗi trong §3 là một khai báo dữ liệu (`FaultSpec`: validViews, requiredJoints, measure, threshold, band, severity, mode), không viết `if` rải rác. Cách này giúp tune, test và sinh tài liệu dễ hơn.
- Chạy được ở hai chế độ: **streaming** (`update(frame)` như hiện nay) và **batch** (`analyzeSequence(seq): SetReport`). Chế độ batch được nhìn cả rep trước khi kết luận, nên ổn định hơn.
- Lỗi chấm theo **rep** dựa trên giá trị cực trị của rep (đáy, đỉnh), không theo từng khung. Debounce theo từng khung (`FaultTracker`) chỉ dùng cho cảnh báo live.

### 7.2 P3: lớp học máy cho lỗi tinh

| Hạng mục | Thiết kế |
|---|---|
| Đơn vị | Một rep, đã tách bởi máy trạng thái, chuẩn hóa thời gian về T khung |
| Đặc trưng | Chuỗi góc khớp (`angles`), vị trí khớp đã chuẩn hóa theo chiều dài thân, vận tốc, cộng đặc trưng tóm tắt của rep (cực trị, thời lượng các pha) |
| Mô hình | Bắt đầu với gradient boosting trên đặc trưng tóm tắt (baseline mạnh, ít dữ liệu). Sau đó dùng ST-GCN/TCN trên chuỗi khi có ≥ vài trăm rep mỗi lỗi |
| So với rep tham chiếu | DTW căn chỉnh rep hiện tại với rep "tốt" của chính người tập (rep hiệu chuẩn) hoặc với một mẫu chuẩn, rồi dùng độ lệch theo pha làm đặc trưng |
| Hiệu chuẩn | Temperature scaling trên tập validation; ngưỡng `uncertain` chọn theo đường coverage–accuracy |
| Kết hợp với luật | Lỗi thô (độ sâu, khóa khớp, cằm qua xà) **luôn do luật quyết định**. Model học chỉ thêm hoặc điều chỉnh các lỗi tinh (valgus động, đổ thân động, kipping tinh) |
| Cá nhân hóa | Rep hiệu chuẩn đầu set; tùy chọn bài kiểm tra cổ chân (knee-to-wall) để nới ngưỡng đổ thân/nhấc gót |

Không dùng VLM hay video-LLM để **phát hiện** lỗi. Trên lỗi squat chúng chỉ đạt balanced accuracy 0,52–0,56, recall ≤ 48%, và có xu hướng nói "đúng".

---

## 8. Bộ đánh giá và dữ liệu (nền móng, bắt đầu ngay P0)

### 8.1 Thu thập

- Mục tiêu ban đầu **[đề xuất, suy từ quy mô EC3D]**: ≥ 100 rep cho mỗi lớp lỗi và mỗi góc máy chính, từ ≥ 15 người khác nhau. Pull-up ưu tiên cao nhất vì không có dataset công khai.
- Mỗi người quay cùng một set từ 2 góc (side + front, hoặc oblique 45°) nếu được. Dữ liệu này dùng được cho cả đánh giá theo góc máy lẫn chế độ 2 camera sau này.
- Có rep đúng, rep có lỗi tự nhiên và rep cố tình làm sai. Ghi rõ loại rep, vì lỗi diễn cường điệu dễ hơn lỗi thật.
- Lấy giấy đồng ý của người được quay cho việc lưu trữ và dùng để huấn luyện.

### 8.2 Gán nhãn

- **≥ 3 người chấm** (PT/HLV), làm độc lập, theo rubric viết sẵn lấy từ §3.
- Nhãn theo **rep × lỗi**: `fault | ok | unclear`. "unclear" là nhãn hợp lệ, không ép người chấm chọn.
- Nhãn đồng thuận lấy theo đa số; rep có ≥ 2 nhãn "unclear" bị loại khỏi tính F1 nhưng giữ lại để đo coverage.
- Nếu có điều kiện, làm **một buổi đo tham chiếu góc khớp** bằng OpenCap 2 điện thoại (hoặc mocap marker) trên 5–10 người. Đây là cách duy nhất để đo sai số độ (°) thay vì chỉ đo sự đồng thuận nhãn.

### 8.3 Đánh giá

- Chia tập theo **người**, không theo rep, để tránh rò rỉ.
- Một script `eval/` chạy mọi chế độ (`local-accurate` với từng model, `server-accurate`) trên cùng tập, rồi xuất bảng: F1/precision/recall theo lỗi × góc máy, κ máy–người vs κ người–người, coverage, MAE góc nếu có tham chiếu.
- **Đã có (khung):** xem `eval/README.md`. App xuất file `formmaxx-eval-v1`, gồm mọi bộ tư thế đã có (MediaPipe, SAM 3D Body), cài đặt, và danh sách rep để gán nhãn `fault | ok | unclear` (nhãn luôn để trống, không chép kết luận của app). `npm run eval` chạy đúng pipeline của app (`src/analysis/pipeline.ts`) rồi ghi `eval/out/report.md`.
- **Regression test:** lưu `PoseSequence` của các video đánh giá làm fixtures (JSON). Vitest chạy analyzer trên các fixtures này và so số rep và verdict với giá trị đã chốt. Mỗi lần đổi ngưỡng trong `config.ts` đều phải chạy lại bước này.
- Giữ nguyên test tổng hợp hiện có (`src/test/synth.ts`) cho các trường hợp biên.

---

## 9. Lớp phản hồi (P4)

- **Đầu vào cho LLM** là JSON có cấu trúc: verdict của từng rep, giá trị đo, ngưỡng, góc máy và mức tin cậy. **Không** gửi video hay keypoint thô.
- Quy tắc: ưu tiên lỗi tiêu chuẩn rep (độ sâu, khóa khớp, cằm qua xà) → lỗi an toàn (valgus) → lỗi phong cách; **một cue mỗi set**; dùng cue hướng ra ngoài ("đẩy sàn ra hai bên").
- LLM không được thêm lỗi không có trong verdict. Kiểm tra tự động: mọi lỗi được nhắc trong văn bản phải thuộc tập `fail`.
- Bản không dùng LLM: các cue soạn sẵn như hiện nay vẫn là phương án mặc định.

---

## 10. Chế độ "pro" 2 camera (P4, tùy chọn)

- Hai điện thoại đặt **cùng một phía**, cách nhau **70–80°**. Cặp quá gần nhau (~28°) cho kết quả kém nhất.
- Đồng bộ thời gian bằng tín hiệu âm thanh (vỗ tay) hoặc chuyển động đầu set.
- Hiệu chuẩn camera bằng bàn cờ in sẵn (giống OpenCap), hoặc tự hiệu chuẩn từ chính khung xương.
- Triangulate kp2D → fit sinh cơ học như §6 với thêm số hạng chiếu lại của camera thứ hai.
- Mục đích chính là để valgus/mặt phẳng trán đáng tin hơn. Mặt phẳng dọc gần như không cải thiện so với 1 camera + fit.

---

## 11. Lộ trình và tiêu chí hoàn thành

| Giai đoạn | Việc chính | File/thành phần | Tiêu chí hoàn thành |
|---|---|---|---|
| **P0a** Sửa định nghĩa | §3: độ sâu, thân–xương chày, nhãn valgus, khóa gối squat, `mode` pull-up, gợi ý góc máy; kiểu `FaultVerdict` + `uncertain` | `src/exercises/*`, `config.ts`, `types.ts`, `index.ts` | Unit test cho từng lỗi mới/sửa, gồm cả trường hợp `uncertain` và `not_applicable` |
| **P0b** Thời gian & khung | §4.3: timestamp theo `currentTime`, reset khi tua, FPS thật | `hooks/usePoseLoop.ts`, `PlaybackControls.tsx` | Thời lượng rep giống nhau ở 0.25×/1× |
| **P0c** `local-accurate` | ✅ Phân tích mọi khung (seek từng khung) → `analyzeClip` → xem lại đồng bộ. Còn lại: làm mượt hai chiều (nếu bộ đánh giá cho thấy có lợi), công cụ đánh dấu xà | `src/pose/`, `src/hooks/`, UI | Không bỏ sót khung; số rep khớp bộ đánh giá |
| **P0d** Bộ đánh giá | §8: quay, rubric, gán nhãn ≥ 3 người, script `eval/`, fixtures. ✅ Khung: định dạng `formmaxx-eval-v1`, nút xuất trong app, `npm run eval` (đếm rep, precision/recall/phủ theo lỗi và theo engine, ngưỡng gợi ý theo dữ liệu). Còn lại: quay + gán nhãn, κ giữa người chấm, chia theo góc máy | `eval/`, `src/eval/`, `src/analysis/` | Có bảng baseline cho MediaPipe (lite/full/heavy, mọi khung) |
| **P1** Server SAM 3D Body | §5: API, worker, bước 1–5, 8–9; `ServerPoseProvider` trong trình duyệt; UI so sánh song song | `server/`, `src/pose/` | Bảng đánh giá so với baseline P0d; rà giấy phép xong |
| **P2** Fit sinh cơ học | §6: OpenSim/SKEL, gravity, điểm bề mặt cho độ sâu IPF, `angles` | `server/` | Cải thiện F1 lỗi thô và/hoặc MAE góc so với P1 (nếu có buổi đo tham chiếu) |
| **P3** Học máy | §7.2: baseline GBM → ST-GCN/TCN, rep tham chiếu, hiệu chuẩn | `ml/`, server | F1 lỗi tinh tăng trên tập test theo người; có đường coverage–accuracy |
| **P4** Phản hồi & 2 camera | §9, §10 | — | Kiểm tra "không bịa lỗi" đạt 100% |

Thứ tự này có chủ ý: P0 không cần hạ tầng, sửa lỗi định nghĩa, và tạo ra bộ đánh giá. Không có bộ đánh giá thì không chứng minh được P1–P3 có tốt hơn hay không.

---

## 12. Rủi ro và câu hỏi mở

| Rủi ro | Ảnh hưởng | Xử lý |
|---|---|---|
| **Giấy phép:** SAM License chưa rõ dùng thương mại; SMPL/SMPL-X/SKEL và weights NLF chỉ phi thương mại; Fitness-AQA phi thương mại | Chặn P1–P2 nếu thương mại hóa | Đọc văn bản giấy phép trước khi viết code P1. Nếu cần, tính phương án mua giấy phép Meshcapade cho SMPL. Fitness-AQA chỉ dùng làm benchmark nội bộ |
| Pull-up chưa được thẩm định (HMR và markerless) | Không biết độ chính xác thật | Bộ đánh giá §8 ưu tiên pull-up; chấm bằng tiêu chí hình học thô |
| Xà/đòn che cổ tay, tay | Mất `no_lockout`, `chin` | `uncertain`; đánh dấu xà; prior tay trên xà khi fit |
| Gương, nhiều người | Phân tích nhầm người | Tracking + cho người dùng chọn người |
| Video quay cầm tay | Sai `pelvisGlobal`, swing | Phát hiện camera di chuyển, tắt các phép đo theo mét |
| Dữ liệu cá nhân (video người thật) | Pháp lý, niềm tin | Đồng ý rõ ràng, thời hạn lưu, nút xóa, không dùng video để train khi chưa có đồng ý |
| Chi phí GPU (~4–6 phút/video 60 giây) | Trải nghiệm chờ | Hàng đợi + thông báo; `local-accurate` cho kết quả sơ bộ ngay |

**Câu hỏi cần chủ dự án trả lời:**
1. Mục tiêu là sản phẩm thương mại hay nghiên cứu? Câu trả lời quyết định lựa chọn model ở §5.2 bước 4.
2. Có GPU sẵn có (máy riêng hay cloud) không?
3. Có tiếp cận được PT/HLV để gán nhãn (≥ 3 người) và có thể tổ chức một buổi đo OpenCap 2 điện thoại không?
4. Pull-up nên mặc định `strict` (USMC) hay `kipping` (CrossFit)?
