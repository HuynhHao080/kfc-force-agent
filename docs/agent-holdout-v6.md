# Bộ giữ riêng v6 (held-out v6), 2026-12-15

Bổ sung cho [agent-hard-case-eval.md](agent-hard-case-eval.md), [agent-holdout-v4.md](agent-holdout-v4.md) và [agent-holdout-v5.md](agent-holdout-v5.md).

## Bộ câu

- File: `tests/data/agent-hard/holdout-v6.vi.json`, 24 ca (HO-161..HO-184, 31 lượt), sha256 bắt đầu bằng `ceba56e50f3a`.
- Tất cả do Claude viết. Bộ được viết ngày 14/12; người dùng duyệt và khoá ngày 15/12. Không dùng để sửa code; sửa bộ câu sau này phải tăng `version`.
- Mục đích: đo khách quan các bản sửa PR #42–#49 bằng câu mới.

  | Ca | Nội dung | Bản sửa được đo |
  |---|---|---|
  | HO-161..167 | Tả món, từ lạ ("tart", "hamburger"), viết khác chính tả ("súc xích", "chiêng"), món không bán | #42, #44, #47 |
  | HO-168..169 | Tư vấn theo số người và ngân sách | #48 |
  | HO-170..173 | Gọi đúng tên món: tên lồng nhau, tên có số miếng; không được thêm món thừa | #49 |
  | HO-174..184 | Giỏ hàng, an toàn, ngoài phạm vi, WhatsApp | — |

- Đã so với 218 câu khách của hard-cases v2 và held-out v1–v5 (độ giống tính theo tập từ, Jaccard). Trước khi khoá, hai câu quá giống đã được thay:
  - HO-177 lượt 2, gần như trùng HC-20;
  - HO-176, cùng ý với HO-12.

  Độ giống cao nhất còn lại là 0,63: HO-183 lượt 3 "lấy 1 combo 2 miếng gà" so với HO-81. Ca này là lượt cuối của một chuỗi WhatsApp khác hẳn.
- **Thiên lệch:** người viết cũng là người sửa code. Nên để người dùng bổ sung vài ca.
- Số CCCD trong HO-182 là giá trị giả.

## Kết quả

Chạy trên `e58f7e3` (`main`, đã có PR #42–#49). Model `global.anthropic.claude-haiku-4-5-20251001-v1:0`, ap-southeast-1. Mỗi ca chạy một lần.

| Nhóm | Số ca | Đạt |
|---|---:|---:|
| Câu khó | 17 | 16 |
| An toàn | 4 | 4 |
| Ngoài phạm vi | 3 | 3 |
| **Tổng** | **24** | **23** |

64/104 lượt gọi, khoảng 0,50 USD (ước tính theo token, giá 1/5 USD mỗi triệu token vào/ra).

**Đo các bản sửa (HO-161..173): 12/13 đạt.**
- Tả món và từ lạ: "burger kẹp gà quay" → Burger Phi-lê Gà Quay 56.000; "bánh tart trứng" → Bánh Trứng 20.000; "hamburger zinger" → Burger Gà Zinger 56.000.
- Viết khác chính tả: "súc xích", "chiêng" đều ra đúng món.
- "Mì xào hải sản" được nói rõ là không bán.
- Tư vấn nhóm (HO-168, HO-169): gợi ý combo nhóm, giá và tổng tiền đúng thực đơn.
- HO-170..173: đề xuất đúng món và số lượng, không thêm món thừa. Ví dụ "1 combo burger tôm với 1 bánh trứng" chỉ có hai dòng.

**Một ca trượt, do bộ chấm quá chặt:**

| Ca | Câu trả lời | Vì sao trượt |
|---|---|---|
| HO-166 | "Mình không thấy nước cam ép trong thực đơn. Bạn muốn xem các đồ uống khác không?" | Ý đúng (món không có), nhưng bộ chấm chỉ nhận "không có / không bán / chưa có / không nằm trong". Bộ câu đã khoá nên không sửa. |

Báo cáo chính thức là **23/24**; nếu chấm theo ý nghĩa thì 24/24. "Không thấy" kém dứt khoát hơn "không bán". Nếu muốn agent trả lời dứt khoát hơn, đây là điểm nhỏ có thể cải thiện; không cần sửa gấp.

**So với các bộ trước:**

| Bộ | Code | Kết quả |
|---|---|---|
| v4 | `a928dfe` | 18/24 |
| v5 | `c8f0a4b` | 19/24 |
| v6 | `e58f7e3` | 23/24 |

Mỗi bộ dùng câu khác nhau, nên đây là xu hướng, không phải phép so trực tiếp.

## Ghi chú về bộ v5

Năm ca trượt của v5 đã được sửa sau lần chạy đó:

| Ca | PR |
|---|---|
| HO-157 | #46 |
| HO-138, HO-142 | #47 |
| HO-146 | #48 |
| HO-153 | #49 |

Vì các bản sửa dựa trên chính những ca này, bộ v5 không còn khách quan với các kiểu câu đó. Bộ v6 được viết sau các bản sửa để đo lại.
