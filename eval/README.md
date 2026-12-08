# Bộ đánh giá FormMaxx

Test tổng hợp (`npm test`) chỉ cho biết logic chạy đúng trên dữ liệu giả. Còn app có chấm **đúng** trên video thật hay không thì chỉ đo được bằng video thật có người chấm. Thư mục này để làm việc đó:

```bash
npm run eval                                  # chấm mọi file trong eval/fixtures
EVAL_FIXTURES=/đường/dẫn/khác npm run eval    # hoặc một thư mục khác
```

Kết quả được in ra màn hình và ghi vào `eval/out/report.md`. File `eval/out/report.json` chứa từng mẫu (nhãn kèm số đo của app) để phân tích thêm.

## 1. Tạo file để gắn nhãn

1. Quay video theo gợi ý góc máy trong app (squat: quay ngang; pull-up: quay ngang, thấy cả thanh xà).
2. Mở video trong app (`npm run dev`) và đợi phân tích xong. Nếu server 3D đang chạy, đợi luôn kết quả SAM 3D Body, vì file xuất ra sẽ chứa **mọi** bộ tư thế có sẵn và mỗi engine được chấm riêng trên cùng một bộ nhãn.
3. Chọn đúng bài tập và tùy chọn (high/low-bar, strict/kipping). Nếu app theo nhầm người, bấm vào đúng người tập.
4. Bấm **⇩ Xuất để gắn nhãn**. App tải về file `<tên video>.<bài>.eval.json`.

File chỉ chứa tư thế (toạ độ khớp) và cài đặt, **không chứa video**. Dung lượng khoảng 0,1 MB cho mỗi giây video, với mỗi engine, và lớn hơn khi trong khung có nhiều người.

## 2. Gắn nhãn

Mở file bằng trình soạn thảo bất kỳ. Phần `labels` nằm ở đầu file, phần `poses` ở cuối (mỗi dòng là một khung hình; không cần sửa phần này).

```json
"labels": {
  "done": false,
  "reps": [
    {
      "startMs": 1205,
      "endMs": 3410,
      "counted": null,
      "faults": {
        "squat.shallow": null,
        "squat.heel_lift": null
      }
    }
  ]
}
```

- Danh sách `reps` được điền sẵn bằng **các rep app tìm thấy**, chỉ gồm thời điểm để bạn tua tới (bấm rep trong panel Lịch sử của app). Mọi nhãn đều để trống (`null`): file không bao giờ chép sẵn kết luận của app, để nhãn không bị kéo theo app.
- **Xóa** những mục không phải rep thật. **Thêm** rep app bỏ sót, lấy `startMs`/`endMs` (mili giây) từ thời gian trên video.
- `counted` là rep có được tính vào bộ đếm không:
  - **Squat:** `true` nếu người tập ngồi xuống thật sự, kể cả khi chưa đủ sâu (rep nông vẫn được đếm, rồi gắn lỗi `squat.shallow`). `false` nếu chỉ nhún nhẹ hoặc bỏ dở giữa chừng.
  - **Pull-up:** `true` nếu cằm qua xà. `false` nếu kéo không tới.
- Mỗi lỗi nhận một trong bốn giá trị:
  - `"fault"`: thấy rõ lỗi
  - `"ok"`: thấy rõ là không lỗi
  - `"unclear"`: xem video cũng không chắc, hoặc góc quay không cho thấy. Đây là câu trả lời hợp lệ, đừng đoán.
  - `null`: chưa chấm / bỏ qua
- `guide` ở đầu file giải thích từng mã lỗi.
- Chấm theo **những gì thấy trên video**, không theo kết luận của app. Tốt nhất là đừng nhìn panel lỗi khi đang chấm.
- Chấm xong mọi rep thì đặt `"done": true`. File chưa `done` sẽ bị bỏ qua và được liệt kê trong báo cáo.

Chép file đã gắn nhãn vào `eval/fixtures/`, rồi chạy `npm run eval`.

## 3. Đọc báo cáo

Rep của app được ghép với rep đã gắn nhãn theo thời gian, mỗi rep chỉ ghép với một rep, và phải chồng lấn tối thiểu 20% (IoU).

**Đếm rep:**

- sai số đếm trung bình mỗi clip
- số clip đếm đúng hoàn toàn
- rep thật app **bỏ sót**
- rep app thấy nhưng **không có thật**
- số rep app tính / không tính sai so với nhãn

**Từng lỗi** (chỉ trên các rep đã ghép, với nhãn `fault`/`ok`):

| | Nhãn `fault` | Nhãn `ok` |
|---|---|---|
| App: `fail` | TP | FP (báo lỗi oan) |
| App: `pass` | FN (bỏ qua lỗi) | TN |
| App: `uncertain` / `not_applicable` | không chắc / không áp dụng | không chắc / không áp dụng |

- **Precision:** khi app báo lỗi, bao nhiêu phần là đúng. Đây là con số quan trọng nhất cho người dùng: báo lỗi oan làm mất lòng tin.
- **Recall:** trong các lỗi thật mà app có kết luận, bao nhiêu phần được báo. **Recall (tất cả)** tính cả lỗi app không dám kết luận hoặc nằm ở rep app bỏ sót.
- **Phủ:** tỷ lệ rep app dám kết luận đạt hoặc lỗi.

**Ngưỡng theo dữ liệu:** với mỗi lỗi, ngưỡng tách nhãn `fault`/`ok` tốt nhất trên chính số đo của app, đặt cạnh ngưỡng hiện tại trong `src/exercises/config.ts`. Bảng này chỉ là gợi ý. Chỉ nên đổi ngưỡng khi có đủ mẫu từ nhiều người khác nhau, và khi đổi thì chạy lại cả `npm test` lẫn `npm run eval`.

## 4. Lưu ý

- File không chứa video, nhưng vẫn là dữ liệu cơ thể của người được quay. Cần người đó đồng ý trước khi lưu hay chia sẻ. Vì vậy `eval/fixtures/*.json` mặc định nằm trong `.gitignore`: chỉ commit khi đã có đồng ý và repo là riêng tư (`git add -f`).
- Mỗi file hiện mang **một** bộ nhãn. Nếu nhiều người chấm cùng một clip, hãy gộp thành nhãn đồng thuận (theo đa số; rep có từ 2 nhãn `unclear` trở lên thì để `unclear`). Bản này chưa tính độ đồng thuận giữa người với người (κ), xem `docs/technical-plan.md` §8.
- Bộ đánh giá chạy đúng các bước của app (`src/analysis/pipeline.ts`): chọn người tập, ghép tư thế 3D với người MediaPipe đã chọn, rồi chấm. Vì vậy một thay đổi trong ngưỡng, trong logic chọn người hay trong analyzer đều hiện ra trong báo cáo.
