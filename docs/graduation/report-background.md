# Bản nháp chương 2: Cơ sở kỹ thuật và liên quan

Bản nháp để sinh viên biên tập lại theo lời của mình. Chương này giải thích các khái niệm mà chương 3 và 4 dùng tới. Mục 2.10 đối chiếu đề tài với các nghiên cứu về gọi công cụ, đặt món qua hội thoại, chèn lệnh, con người duyệt và đánh giá agent, cùng dự án One Team mà nhóm tham khảo khi chọn đề tài.

## 2.1 Model ngôn ngữ lớn và tool use

Model ngôn ngữ lớn (large language model, LLM) là model được huấn luyện trên lượng văn bản rất lớn để dự đoán chữ tiếp theo; nhờ đó nó có thể đọc hiểu câu tự nhiên và viết câu trả lời. Có ba cách thường gặp để làm cho một model huấn luyện sẵn làm được việc của một hệ thống cụ thể:

| Cách | Làm gì | Có đổi trọng số model không |
|---|---|---|
| Prompt và context (in-context) | Mỗi lần gọi, đưa cho model hướng dẫn, ví dụ và dữ liệu cần thiết | Không |
| Truy xuất dữ liệu (retrieval, tool) | Model gọi công cụ để lấy dữ liệu hiện hành thay vì nhớ | Không |
| Tinh chỉnh (fine-tuning) | Huấn luyện thêm model trên dữ liệu riêng | Có |

Đề tài dùng hai cách đầu, không tinh chỉnh model.

**Tool use** (còn gọi là function calling) cho phép model trả về một yêu cầu gọi công cụ có cấu trúc thay vì chỉ trả về chữ. Ứng dụng khai báo danh sách công cụ, mỗi công cụ có tên, mô tả và schema JSON cho tham số. Khi model quyết định gọi công cụ, ứng dụng kiểm tham số theo schema, tự chạy công cụ, rồi gửi kết quả lại cho model để nó tiếp tục. Vòng lặp "model chọn công cụ → ứng dụng chạy → model đọc kết quả" là cách một **agent** làm việc nhiều bước. Điểm quan trọng: model không tự chạy được gì; nó chỉ chạm tới hệ thống qua những công cụ mà ứng dụng cho phép. Xem tài liệu tool use chính thức của Anthropic (tài liệu tham khảo số 6).

## 2.2 Rủi ro của agent và cách kiểm soát

Model có thể **trả lời sai một cách tự tin** (bịa tên món, bịa giá), **hiểu nhầm ý định** (coi "ok" là đồng ý đặt đơn), hoặc bị **chèn lệnh** qua nội dung người dùng gửi (prompt injection). Vì vậy một agent thao tác trên dữ liệu thật cần các lớp kiểm soát nằm ngoài model:

- **Đặc quyền tối thiểu cho công cụ:** chỉ cấp công cụ đọc và công cụ đề xuất; không cấp công cụ ghi.
- **Kiểm tra theo schema:** mọi tham số model gửi đều được kiểm kiểu và miền giá trị bằng code.
- **Rule engine:** luật nghiệp vụ viết bằng code, cho kết quả giống nhau với cùng đầu vào, có mã để truy vết.
- **Con người duyệt (human-in-the-loop):** thao tác thay đổi dữ liệu chỉ chạy khi người dùng xác nhận đúng đề xuất đã xem.
- **Kiểm câu trả lời trước khi gửi:** đối chiếu con số và tên món trong câu trả lời với dữ liệu thật.

## 2.3 Semantic layer, context layer và rule engine

- **Semantic layer** là "từ điển nghiệp vụ": mỗi khái niệm (cỡ món, đơn vị, nhóm đồ uống) chỉ được định nghĩa ở một nơi, có phiên bản, và mọi phần của hệ thống cùng đọc từ đó.
- **Context layer** là phần chọn đúng và đủ thông tin đưa cho model ở mỗi lần gọi; đưa ít mà đúng thay vì nhồi toàn bộ dữ liệu.
- **Rule engine** là phần quyết định kết quả nghiệp vụ; model chỉ giải thích hoặc đề xuất.

Cách tổ chức này còn được gọi là context engineering: thiết kế, đo và cải tiến những gì model được thấy, thay vì sửa prompt theo cảm tính.

## 2.4 Nhất quán dữ liệu

- **Giao dịch và tính nguyên tử (atomicity):** một thao tác gồm nhiều bước ghi phải hoặc xong hết, hoặc như chưa xảy ra.
- **Idempotency:** gửi lại cùng một yêu cầu cho cùng một kết quả, không tạo thêm hiệu ứng. Kỹ thuật thường dùng là khoá idempotency do client sinh ra và gửi kèm; server dùng khoá đó để nhận ra yêu cầu lặp lại, ví dụ khi phản hồi bị mất và client gửi lại.
- **Kiểm soát đồng thời lạc quan (optimistic concurrency):** mỗi bản ghi có số phiên bản (revision); lần ghi kèm phiên bản đã đọc và chỉ thành công nếu phiên bản chưa đổi (compare-and-set). Cách này tránh hai thao tác đồng thời ghi đè lên nhau mà không cần giữ khoá lâu.
- **Chụp dữ liệu (snapshot):** đơn lưu lại tên và giá tại lúc đặt để không bị ảnh hưởng khi thực đơn đổi sau đó.
- **Máy trạng thái (state machine):** đơn chỉ được đi qua các bước cho phép; mỗi lần chuyển kèm trạng thái mong đợi để phát hiện thao tác dựa trên dữ liệu cũ.
- **Khoá trong tiến trình và giao dịch phân tán:** khoá trong bộ nhớ chỉ có tác dụng trong một tiến trình; nhiều tiến trình cần cơ sở dữ liệu hỗ trợ giao dịch hoặc điều kiện ghi.

## 2.5 Xác thực, phiên và chữ ký

- **Cookie phiên** đặt cờ `HttpOnly` (mã JavaScript trên trang không đọc được) và `SameSite`; server giữ danh sách phiên để thu hồi khi đăng xuất.
- **Kiểm tra nguồn gốc request** (header `Origin`) để chống tấn công giả mạo yêu cầu từ trang khác (CSRF).
- **Băm mật khẩu** bằng hàm chậm có muối như scrypt; tham số theo khuyến nghị của OWASP [3].
- **HMAC** (mã xác thực thông điệp dùng khoá bí mật) để kiểm một thông điệp đúng do bên giữ khoá gửi và không bị sửa; so sánh kết quả bằng phép so sánh thời gian hằng để không lộ thông tin qua thời gian phản hồi [2].

## 2.6 Nền tảng web

- **Next.js App Router và Route Handlers:** giao diện và API nằm chung một ứng dụng; mỗi API là một file xử lý HTTP theo đường dẫn [1]. Server Components chạy phía server, Client Components chạy trên trình duyệt cho phần tương tác.
- **TypeScript ở chế độ strict** và **Zod** để kiểm dữ liệu vào lúc chạy: kiểu tĩnh không đủ vì dữ liệu từ client và từ model đều không đáng tin.
- **Kiến trúc nhiều lớp với repository và provider:** route gọi service, service gọi repository (lưu trữ) và provider (model); thay đổi hạ tầng không làm đổi nghiệp vụ.

## 2.7 WhatsApp Cloud API và Telegram Bot API

WhatsApp Cloud API của Meta cho doanh nghiệp nhận và gửi tin qua HTTP [5]:

- **Webhook:** Meta gửi tin của khách tới một URL do ứng dụng khai báo. Lúc đăng ký, Meta gọi URL với `hub.mode`, `hub.verify_token`, `hub.challenge`; ứng dụng trả lại `hub.challenge` nếu verify token đúng.
- **Chữ ký:** mỗi webhook có header `X-Hub-Signature-256` là HMAC-SHA256 của nội dung với App Secret; ứng dụng phải kiểm trước khi xử lý.
- **Cửa sổ 24 giờ:** doanh nghiệp chỉ gửi tin tự do trong vòng 24 giờ kể từ tin gần nhất của khách; ngoài khoảng đó phải dùng mẫu tin đã duyệt.
- **Tin có nút** (interactive message) cho phép khách bấm lựa chọn thay vì gõ chữ; đề tài dùng nút cho bước xác nhận và chốt đơn.
- **Số thử nghiệm và chế độ phát triển:** app ở chế độ phát triển chỉ nhận webhook thử từ bảng điều khiển; muốn nhận tin thật phải phát hành app. Số thử nghiệm chỉ gửi tới các số người nhận đã đăng ký.

Telegram Bot API cũng dùng HTTP [13], nhưng khác ở các điểm sau:

- **Hai cách nhận tin:** Telegram gọi webhook do ứng dụng đăng ký, hoặc ứng dụng tự hỏi `getUpdates`. Một bot chỉ dùng được một cách tại một thời điểm.
- **Xác thực webhook:** ứng dụng đặt một mã bí mật khi đăng ký; Telegram gửi lại mã đó trong header `X-Telegram-Bot-Api-Secret-Token` ở mỗi lần gọi.
- **Nút trong tin:** lượt bấm tới ứng dụng dưới dạng `callback_query`; ứng dụng có thể sửa nội dung tin đã gửi.
- **Danh tính:** khách được nhận diện bằng chat ID, không phải số điện thoại. Khách có thể tự gửi số bằng một nút riêng.
- **Không có cửa sổ 24 giờ:** bot nhắn được cho người đã mở cuộc trò chuyện với bot, tới khi người đó chặn bot.

## 2.8 Hạ tầng AWS

- **Amazon Bedrock:** dịch vụ gọi model qua API; đề tài dùng `InvokeModel` [4] với một inference profile toàn cầu cho Haiku 4.5.
- **EC2, EBS, CloudFront:** máy ảo chạy ứng dụng, ổ đĩa giữ dữ liệu và CloudFront tiếp nhận HTTPS từ trình duyệt. Chi tiết kết nối đến máy chủ ở mục 4.9.
- **Secrets Manager:** lưu mật khẩu quản trị, khoá phiên, token WhatsApp và Telegram; ứng dụng đọc lúc khởi động, không ghi vào mã nguồn.
- **CloudFormation và change set:** khai báo toàn bộ hạ tầng bằng template; change set cho xem trước các thay đổi trước khi thực hiện.
- **Systems Manager (SSM):** gửi lệnh tới máy chủ mà không mở cổng SSH.

## 2.9 Đánh giá hệ thống dùng model ngôn ngữ

- **Bộ kiểm tra giữ riêng (held-out):** khoá bộ câu trước lượt đo đầu. Khi nhóm đã xem lỗi và sửa hệ thống, dùng bộ câu mới để đo bản sửa. Lượt chạy lại chính bộ cũ dùng để kiểm tra hồi quy.
- **Chỉ số theo tầng:** hiểu ý định (Intent), nhận đúng món và số lượng (Entity), đề xuất đúng thao tác giỏ (Cart Operation), hoàn thành tác vụ (Task Completion), lỗi giao dịch (Transaction Error), đơn trái phép (Unauthorized Order) và độ trễ (Latency).
- **Baseline:** một thiết kế đơn giản hơn chạy trên cùng model và cùng dữ liệu. Chênh lệch điểm phản ánh cả nhóm thay đổi về công cụ, luật và quy trình xác nhận. Đo tác động riêng từng thành phần cần thêm thí nghiệm.
- **Model trả lời khác nhau giữa các lần chạy**, nên một ca chạy một lần chỉ cho thấy xu hướng; muốn kết luận chắc hơn phải chạy lặp.

## 2.10 Nghiên cứu liên quan

**Gọi công cụ.** ReAct của Yao và cộng sự xen kẽ suy luận với hành động để model lấy thông tin mới và tiếp tục tác vụ [8]. Toolformer của Schick và cộng sự dùng phương pháp tự giám sát để huấn luyện model chọn API, tham số và cách dùng kết quả [9]. Đề tài dùng khả năng gọi công cụ sẵn có của Haiku 4.5. Ứng dụng khai báo công cụ, kiểm dữ liệu trả về và yêu cầu khách xác nhận trước khi ghi. Nhật ký của nhóm lưu tên công cụ và mã luật, nên có thể truy ngược vì sao một đề xuất bị giữ lại.

**Hiểu đơn món ăn.** Arkoudas và cộng sự công bố bộ dữ liệu PIZZA để dịch câu gọi pizza và đồ uống tiếng Anh thành cấu trúc mà hệ thống phía sau chạy được. Dữ liệu huấn luyện sinh bằng máy, còn 1.357 câu kiểm tra do người viết. Khi model BART sinh thẳng cấu trúc chạy được, tỉ lệ khớp hoàn toàn là 78,56%, so với 62,17% khi sinh cây nhãn bám theo câu chữ [14]. Benigeri và Birnbaum thử 7 model lớn với đúng một lần sửa đơn đồ ăn nhanh. Độ chính xác trung bình là 97,7% trên bộ phủ rộng và 93,4% trên bộ tập trung vào các kiểu khó. Bắt model trả về một thao tác sửa đơn có tham số, rồi để mã chạy thao tác đó, tăng thêm 3,2 điểm phần trăm nhưng vẫn còn lỗi. Khi được phép hỏi lại, model chỉ hỏi ở 11% số ca [15]. Hai bài ủng hộ cách làm của đề tài: AI trả về thao tác giỏ có cấu trúc, không tự viết lại cả giỏ. Hai bài cũng cho thấy chỉ có cấu trúc thì chưa đủ, nên đề tài thêm bước kiểm tra trên máy chủ và bước khách xác nhận.

**Tiếng Việt.** Dao và cộng sự công bố PhoATIS, gồm 5.871 câu hỏi về chuyến bay được dịch từ tiếng Anh, có nhãn ý định và nhãn thông tin. Model tốt nhất của họ đúng ý định 97,62% và đúng toàn câu 86,25% [16]. Cách này cần dữ liệu gán nhãn để huấn luyện. Đề tài không huấn luyện: Haiku 4.5 đọc câu của khách, còn từ điển nghiệp vụ và mã trên máy chủ kiểm lại. Chỉ số Intent và Entity ở chương 5 dùng tên tương tự nhưng cách tính và lĩnh vực khác, nên không so trực tiếp được với PhoATIS.

**Tách model khỏi luật nghiệp vụ.** Bocklisch và cộng sự (Rasa) cho model dịch hội thoại thành vài lệnh, ví dụ bắt đầu một luồng hoặc điền một ô thông tin; phần còn lại chạy theo luồng do lập trình viên viết. Hệ thống đạt 95,8% trong 71 hội thoại thử, so với 47,9% của cách phân loại ý định. Tác giả lưu ý bộ thử này đã dùng khi xây hệ thống và không nên coi là thước đo định lượng chặt chẽ [17]. Đây là thiết kế gần với đề tài nhất. Đề tài khác ở ba điểm: model được tự chọn công cụ tra cứu trong tối đa 4 lần gọi, model tự viết câu trả lời nên cần thêm bộ kiểm câu trả lời, và mọi đề xuất đổi giỏ từ tin nhắn đều phải qua nút xác nhận, không phụ thuộc vào từng luồng.

**Chèn lệnh.** AgentDojo đo khả năng chống chèn lệnh với 97 tác vụ và 629 ca bảo mật, kiểm bằng trạng thái thật của môi trường thay vì nhờ một model khác chấm. Trong bài, kẻ tấn công giấu lệnh trong dữ liệu mà công cụ trả về, còn người dùng được coi là trung thực [18]. CaMeL chống kiểu tấn công này bằng thiết kế: một model chỉ lập kế hoạch từ yêu cầu của người dùng, một model khác đọc dữ liệu không tin cậy nhưng không có công cụ, và mã kiểm quyền trước mỗi lần gọi. Hệ thống giải được 77% tác vụ, so với 84% khi không bảo vệ; độ an toàn đổi bằng một phần khả năng hoàn thành [19]. Đề tài gặp tình huống khác: dữ liệu công cụ đến từ thực đơn và giỏ của chính hệ thống, còn người thử phá là khách đang nhắn tin. Vì vậy bộ thử phá ở mục 5.13 chỉ gồm câu của khách. Đề tài theo cùng nguyên tắc với CaMeL là không trông chờ model tự chống được lệnh xấu, nhưng làm đơn giản hơn: vòng lặp agent không có công cụ nào ghi giỏ hoặc tạo đơn. Đề tài chưa thử lệnh giấu trong dữ liệu công cụ, và không có bảo đảm hình thức như CaMeL.

**Con người duyệt.** Magentic-UI của Microsoft Research hỏi người dùng trước những hành động khó hoàn tác. Lập trình viên xếp sẵn mỗi loại hành động vào nhóm luôn hỏi, không bao giờ hỏi hoặc có thể hỏi; một model quyết định cho nhóm cuối. Với cấu hình mặc định, không ca nào trong 24 ca tấn công do nhóm tác giả tự soạn thành công [20]. Bài này cũng nêu một điểm bất lợi cho thiết kế của đề tài: 6 trong 12 người tham gia cho rằng không cần duyệt khi thêm món vào giỏ, vì rủi ro thấp; họ muốn duyệt ở bước như thanh toán. CaMeL cũng cảnh báo người dùng bị hỏi quá nhiều sẽ bấm đồng ý theo thói quen [19]. Đề tài vẫn giữ nút xác nhận cho thay đổi giỏ, vì AI có thể hiểu sai món hoặc số lượng và nút này là chỗ khách thấy lỗi trước khi giỏ đổi. Cái giá là khách phải bấm thêm. Mục 5.14 đếm số thao tác của cả đơn; nhóm chưa đo khách có đọc kỹ đề xuất trước khi bấm hay không.

**Đánh giá agent theo tác vụ.** τ-bench mô phỏng người dùng hội thoại với agent có API và quy tắc nghiệp vụ, gồm 115 tác vụ bán lẻ và 50 tác vụ hàng không. Tác giả so trạng thái cuối của cơ sở dữ liệu với trạng thái mong đợi, và dùng pass^k, tức xác suất cả k lần chạy đều đạt, để đo độ ổn định. GPT-4o đạt 61,2% tác vụ bán lẻ khi tính một lần chạy, nhưng dưới 25% khi đòi cả 8 lần đều đạt [10]. Quy tắc bán lẻ của τ-bench cũng buộc agent xin khách đồng ý trước khi đổi dữ liệu, nhưng đó là quy tắc viết trong prompt để model tự tuân theo; bài nêu rõ agent có thể bỏ qua bước này. Trong đề tài, bước đó do mã trên máy chủ bắt buộc. Đề tài cũng chấm dựa trên trạng thái giỏ và tách riêng luồng đặt đơn đến bảng bếp.

**Độ tin cậy của số đo.** Miller đề nghị coi mỗi lần đánh giá model là một thí nghiệm: báo sai số kèm điểm, so hai model trên từng câu giống nhau thay vì so hai điểm trung bình, và nếu hỏi lặp mỗi câu nhiều lần thì số mẫu độc lập vẫn là số câu [21]. Kết quả ở chương 5 đến nay là các bộ nhỏ, mỗi ca chạy một lần, nên chỉ mô tả các lượt đó và chưa đủ để kết luận về những chênh lệch nhỏ. Đợt chạy lặp mà nhóm lên kế hoạch sẽ theo ba nguyên tắc trên và báo thêm số ca đạt ở mọi lượt, cùng ý với pass^k.

**Tóm tắt so sánh**

| Công trình | Điểm gần với đề tài | Đề tài khác ở đâu |
|---|---|---|
| PIZZA [14], sửa đơn đồ ăn [15] | Biến câu gọi món thành cấu trúc hoặc thao tác mà mã chạy được | Hội thoại tiếng Việt nhiều lượt; máy chủ kiểm giá; khách xác nhận |
| PhoATIS [16] | Hiểu ý định và thông tin trong câu tiếng Việt | Không huấn luyện model; chấm tới trạng thái giỏ |
| Rasa CALM [17] | Model đề xuất lệnh, mã chạy nghiệp vụ | Model tự chọn công cụ tra cứu; có bộ kiểm câu trả lời; nút xác nhận cho mọi đề xuất |
| AgentDojo [18], CaMeL [19] | Bảo vệ bằng thiết kế và mã, kiểm bằng trạng thái thật | Người tấn công là khách, không phải dữ liệu bên thứ ba; cách bảo vệ đơn giản hơn, không có bảo đảm hình thức |
| Magentic-UI [20] | Hỏi người dùng trước hành động quan trọng | Hỏi ở mọi đề xuất đổi giỏ, không nhờ model quyết định khi nào cần hỏi |
| τ-bench [10] | Chấm theo trạng thái dữ liệu; quy tắc xin khách đồng ý | Bước đồng ý do mã bắt buộc; bộ câu nhỏ hơn và do nhóm tự dựng |

Trong các công trình ở mục này, chưa bài nào xét cùng lúc hội thoại đặt món tiếng Việt, giá do máy chủ kiểm, nút xác nhận do mã bắt buộc và đường đi của đơn tới bếp. Đề tài ghép các ý tưởng đã có vào một hệ thống chạy được và đo hệ thống đó. Đề tài không đề xuất model hay thuật toán học máy mới, và nhận xét này chỉ dựa trên các bài đã nêu, không phải kết quả tổng quan có hệ thống.

**Dự án tham khảo ở FCAJ.** One Team trình bày KFCBot, trợ lý đặt món trên Zalo và WhatsApp [11]. Danh mục dự án FCAJ liệt kê Bedrock AgentCore, API Gateway, Lambda, SQS, Step Functions và DynamoDB [12]. Nhóm lấy ý tưởng đặt món qua hội thoại và tự cài hệ thống phục vụ khóa luận, với Next.js một tiến trình, Bedrock và bảng bếp. Phần nhóm đánh giá là cơ chế tách đề xuất khỏi thao tác ghi, gồm kiểm tra giá, xác nhận của khách và đặt đơn có idempotency. Tài liệu One Team dùng để đối chiếu phạm vi và kiến trúc. So sánh thực nghiệm trong chương 5 dùng baseline do nhóm dựng trên cùng bộ câu.

## Tài liệu tham khảo

Các nguồn 1–7 và 22 là tài liệu kỹ thuật. Nguồn 8–10 và 14–21 là công trình nghiên cứu; các nguồn ghi arXiv là bản công bố trước, chưa chắc đã qua bình duyệt. Nguồn 11–12 là thông tin công khai về dự án tham khảo. Nguồn 13 là tài liệu kỹ thuật của Telegram.

1. Next.js — Route Handlers. https://nextjs.org/docs/app/getting-started/route-handlers
2. Node.js — crypto (scrypt, HMAC, timingSafeEqual). https://nodejs.org/api/crypto.html
3. OWASP — Password Storage Cheat Sheet. https://cheatsheetseries.owasp.org/cheatsheets/Password_Storage_Cheat_Sheet.html
4. AWS — Amazon Bedrock InvokeModel API reference. https://docs.aws.amazon.com/bedrock/latest/APIReference/API_runtime_InvokeModel.html
5. Meta — WhatsApp Cloud API. https://developers.facebook.com/docs/whatsapp/cloud-api
6. Anthropic — Tool use with Claude. https://platform.claude.com/docs/en/agents-and-tools/tool-use/overview ; AWS — Anthropic Claude Messages API trên Amazon Bedrock. https://docs.aws.amazon.com/bedrock/latest/userguide/model-parameters-anthropic-claude-messages.html
7. AWS — Updating stacks using change sets (CloudFormation). https://docs.aws.amazon.com/AWSCloudFormation/latest/UserGuide/using-cfn-updating-stacks-changesets.html ; AWS — What is AWS Secrets Manager? https://docs.aws.amazon.com/secretsmanager/latest/userguide/intro.html
8. Yao, S. và cộng sự (2023). [ReAct: Synergizing Reasoning and Acting in Language Models](https://iclr.cc/virtual/2023/poster/11003). ICLR 2023.
9. Schick, T. và cộng sự (2023). [Toolformer: Language Models Can Teach Themselves to Use Tools](https://proceedings.neurips.cc/paper/2023/hash/d842425e4bf79ba039352da0f658a906-Abstract-Conference.html). NeurIPS 2023.
10. Yao, S., Shinn, N., Razavi, P. và Narasimhan, K. (2024). [τ-bench: A Benchmark for Tool-Agent-User Interaction in Real-World Domains](https://arxiv.org/abs/2406.12045). Bản công bố trên arXiv.
11. Trường Đại học FPT (2026). [Sinh viên Trường Đại học FPT chinh phục Top 1 tại Agentic AI Build Week 2026](https://daihoc.fpt.edu.vn/hcm/sinh-vien-truong-dai-hoc-fpt-chinh-phuc-top-1-tai-agentic-ai-build-week-2026).
12. AWS FCAJ. [Learning roadmap, mục Agentic Ordering for KFC Vietnam](https://awsfcaj.com/roadmap). Danh mục dự án công khai.
13. Telegram — Bot API. https://core.telegram.org/bots/api
14. Arkoudas, K. và cộng sự (2022). [PIZZA: A new benchmark for complex end-to-end task-oriented parsing](https://arxiv.org/abs/2212.00265). arXiv:2212.00265.
15. Benigeri, S. và Birnbaum, L. (2026). [Characterizing and assessing robust conversational interaction: Amendments in order specification](https://aclanthology.org/2026.findings-emnlp.1380/). Findings of EMNLP 2026, tr. 29321–29360.
16. Dao, M. H., Truong, T. H. và Nguyen, D. Q. (2021). [Intent Detection and Slot Filling for Vietnamese](https://arxiv.org/abs/2104.02021). INTERSPEECH 2021.
17. Bocklisch, T., Werkmeister, T., Varshneya, D. và Nichol, A. (2024). [Task-Oriented Dialogue with In-Context Learning](https://arxiv.org/abs/2402.12234). arXiv:2402.12234.
18. Debenedetti, E. và cộng sự (2024). [AgentDojo: A Dynamic Environment to Evaluate Prompt Injection Attacks and Defenses for LLM Agents](https://proceedings.neurips.cc/paper_files/paper/2024/hash/97091a5177d8dc64b1da8bf3e1f6fb54-Abstract.html). NeurIPS 2024, Datasets and Benchmarks Track.
19. Debenedetti, E. và cộng sự (2025). [Defeating Prompt Injections by Design](https://arxiv.org/abs/2503.18813v2). arXiv:2503.18813, bản 2 ngày 24/06/2025.
20. Mozannar, H. và cộng sự (2025). [Magentic-UI: Towards Human-in-the-loop Agentic Systems](https://arxiv.org/abs/2507.22358). arXiv:2507.22358.
21. Miller, E. (2024). [Adding Error Bars to Evals: A Statistical Approach to Language Model Evaluations](https://arxiv.org/abs/2411.00640). arXiv:2411.00640.
22. OWASP. [Top 10 for LLM Applications 2026](https://genai.owasp.org/top-10-for-llm-applications-2026/). Đọc ngày 27/12/2026.
