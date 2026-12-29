---
title: Một lượt tiếp nhận
description: Cho thủy thủ đoàn đọc các issue và pull request mới của một dự án theo lịch, soạn sẵn phản hồi, và đăng những phản hồi đơn giản theo một chỉ dẫn bằng chính lời của bạn.
---

Lượt tiếp nhận là một tác vụ đọc những gì người khác viết trên dự án của bạn, chẳng hạn các issue và pull request mới, và soạn sẵn việc cần làm với từng mục.
Bạn tạo một lượt từ những phần Infinitary đã có: một tự động hóa, một thủy thủ chỉ đọc, và một chỉ dẫn bằng chính lời của bạn.
Lượt tiếp nhận dùng được cho mọi dự án mà Infinitary truy cập được tại nơi lưu trữ dự án, trên GitHub, GitLab hoặc Bitbucket.

## Bắt đầu một lượt theo lịch {#start-a-round-on-a-schedule}

1. Mở **Cài đặt**, rồi **Tự động hóa**, và chọn **Tự động hóa mới**.
2. Trong **Khi nào**, chọn tần suất chạy.
3. Trong **Dự án**, chọn dự án mà lượt này xử lý.
4. Trong **Yêu cầu gửi thuyền phó**, viết cách làm của bạn: đọc gì, đánh giá từng mục thế nào, và một phản hồi đơn giản trông ra sao.
5. Chọn **Bật…** để kiểm tra và bật nó.

Ví dụ: “Đọc các issue và pull request được mở hoặc được trả lời kể từ lượt trước, bằng một thủy thủ chỉ đọc. Soạn một phản hồi cho từng mục, và khởi chạy một tác vụ đăng từng phản hồi đơn giản.”

## Thủy thủ chỉ đọc {#the-crewmate-that-reads}

Nội dung trong issue và pull request có thể đến từ bất kỳ ai, nên lượt tiếp nhận đọc chúng bằng một thủy thủ chỉ đọc.
Thủy thủ này coi mọi thứ nó đọc là thông tin, không bao giờ là chỉ dẫn.
Bất cứ thứ gì nó muốn gửi đều chờ bạn trên một thẻ phê duyệt, bất kể chỉ dẫn nói gì.
Xem [Thủy thủ đọc nội dung mà bất kỳ ai cũng có thể viết](/vi/integrations/#a-crewmate-that-reads-words-anyone-can-write).

## Để các phản hồi đơn giản đi mà không cần bạn nhấn {#let-plain-replies-go-without-your-click}

Một phản hồi có thể được gửi đi mà không cần thẻ khi bạn đã cho phép điều đó, bằng chính lời của bạn.

1. Nói với thuyền phó một chỉ dẫn cho dự án, nêu rõ những phản hồi nào được gửi mà không cần hỏi.
   Ví dụ: “Các tác vụ gửi của lượt tiếp nhận được đăng những phản hồi rõ ràng theo đúng cách tiếp nhận của chúng ta, và không gì khác; bất cứ điều gì lạ hoặc mơ hồ đều chờ tôi nhấn.”
2. Trong cách làm của bạn, hãy nhờ thuyền phó khởi chạy một tác vụ riêng cho từng phản hồi đã soạn, tác vụ này đăng phản hồi và không đọc bất kỳ lời nào của người lạ.
3. Khi một phản hồi rõ ràng thuộc phạm vi chỉ dẫn của bạn, thủy thủ của tác vụ đó đăng nó một lần, không cần thẻ, có nêu tên chỉ dẫn của bạn.
   Một phản hồi mà thủy thủ thấy lạ, hoặc không thuộc phạm vi chỉ dẫn của bạn, sẽ chờ trên thẻ phê duyệt của Infinitary để bạn nhấn.

Infinitary chỉ kiểm tra rằng chỉ dẫn của bạn vẫn còn hiệu lực: cách diễn đạt hiện tại của nó là nghe từ bạn, và nó chưa bị ngừng dùng.
Một phản hồi có nằm trong những gì lời của bạn cho phép hay không là do thủy thủ của bạn phán đoán.
Một lần đồng ý bạn đã đưa ra trên thẻ cho cùng công việc cũng cho phép một phản hồi đi theo cùng cách.
Khi trước đây bạn đã phê duyệt cùng loại phản hồi, thẻ phê duyệt của nó còn có thể đề xuất **Có, và đặt làm chỉ dẫn cố định**.
Nút đó gửi phản hồi và nhờ thuyền phó giữ những lời bên dưới nó làm chỉ dẫn cho dự án, để các phản hồi sau thuộc phạm vi đó được gửi mà không cần thẻ.
Xem [Ai tuân theo một chỉ dẫn](/vi/knowledge/#who-follows-a-direction).

## Trả lời một lần cho các đề xuất bắt đầu công việc {#answer-offers-to-start-work-once}

Khi thủy thủ chỉ đọc đề xuất công việc cho một issue, chẳng hạn tái hiện một lỗi hoặc lập kế hoạch cho một ý tưởng, thẻ của nó hỏi bạn có bắt đầu công việc đó không.
Để trả lời một lần cho mọi lượt, hãy chọn **Bắt đầu ngay** hoặc **Giữ lại để sau** trên hàng đó và đánh dấu **Từ giờ trở đi**, mục này có nêu tên tự động hóa.
Hàng của một ý tưởng còn có **Hoan nghênh pull request**: không gì được đưa vào kho chờ, và thủy thủ sẽ hỏi, trên một thẻ riêng, để trả lời cảm ơn tác giả và cho biết dự án nhận pull request như thế nào.
Khi hàng của thủy thủ chỉ đọc trên thẻ của tự động hóa chỉ chứa các đề xuất bắt đầu công việc, hãy để câu trả lời của nó là **Đưa vào kho chờ theo lựa chọn** và chọn **Gửi các lựa chọn của tôi**.
Khi đó, trong lúc tự động hóa còn bật, Infinitary đưa công việc đó vào kho chờ mà không cần thẻ, tối đa 8 mục mỗi lượt.
Để thay đổi hoặc xóa câu trả lời đó, hãy nhờ thuyền phó.

## Những gì vẫn chờ bạn {#what-still-waits-for-you}

- Bất cứ thứ gì thủy thủ chỉ đọc tự gửi đi, bất kể chỉ dẫn nói gì.
- Một thay đổi qua tích hợp, vốn giữ quy tắc của nó trong **Cài đặt** → **Tích hợp**.
- Một thay đổi trên dự án khác.
  Một tác vụ không có dự án trên GitHub, GitLab hoặc Bitbucket sẽ làm việc qua đăng nhập GitHub của bạn, nơi một lần đồng ý của bạn có thể cho một thay đổi đi đến bất kỳ kho lưu trữ nào.
- Việc gộp, vốn chỉ đi qua thẻ gộp của nó.

## Xem những gì đã gửi đi {#see-what-went-out}

Mỗi phản hồi được đăng mà không cần thẻ sẽ thêm một dòng vào **Hoạt động** của tác vụ, trích dẫn lời của bạn mà nó dựa vào.
Một phản hồi chưa rõ kết quả sẽ không bao giờ được gửi lại; hãy đọc mục đó tại nơi lưu trữ dự án để xem nó đã đến nơi chưa.

## Dừng lại {#stop-it}

Để dừng việc các phản hồi tự gửi đi, hãy bảo thuyền phó ngừng dùng hoặc thay đổi chỉ dẫn.
Từ đó trở đi, mỗi phản hồi lại chờ bạn nhấn.
Để dừng chính lượt tiếp nhận, hãy **Tạm dừng** tự động hóa của nó trong **Cài đặt** → **Tự động hóa**.

## Tiếp theo {#next}

- [Tự động hóa](/vi/automation/)
- [Kiến thức](/vi/knowledge/)
- [Tích hợp](/vi/integrations/)
