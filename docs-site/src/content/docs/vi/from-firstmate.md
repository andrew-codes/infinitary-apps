---
title: Chuyển từ kunchenguid/firstmate
description: Đưa các dự án, tác vụ đang xếp hàng, tùy chọn lâu dài và tệp bí mật của bạn từ một thư mục kunchenguid/firstmate vào Infinitary mà không thay đổi thư mục đó.
---

Nếu bạn đã chạy các dự án bằng [kunchenguid/firstmate](https://github.com/kunchenguid/firstmate) trong terminal, Infinitary có thể chuyển thiết lập của bạn sang chỉ với hai lựa chọn.
Thư mục `kunchenguid/firstmate` của bạn không bao giờ bị thay đổi, nên nó vẫn hoạt động trong lúc bạn chuyển và sau khi bạn chuyển xong.

## Việc chuyển diễn ra thế nào {#how-a-move-works}

1. Nhấn **Chuyển các dự án của tôi sang đây** bên dưới các gợi ý mở đầu của lần mở đầu tiên, nhấn **Chuyển thiết lập kunchenguid/firstmate sang đây** trong Cài đặt → **Dự án** (hoặc chạy lệnh cùng tên), hoặc hỏi thẳng thuyền phó của bạn và nêu đường dẫn đến thư mục `kunchenguid/firstmate` của bạn.
   Trên máy tính của thuyền phó, các nút và lệnh này mở trình chọn thư mục và soạn sẵn yêu cầu kèm đường dẫn của thư mục đó trong ô tin nhắn mà không gửi đi.
2. Một thủy thủ đọc thư mục đó và mọi thư mục gốc second-mate cục bộ mà không thay đổi tệp nào, rồi báo cáo các dự án tìm thấy.
3. Thuyền phó của bạn đề xuất các dự án đó trên thẻ thiết lập dự án của chính Infinitary.
   Chọn những gì cần thêm và điều chỉnh cài đặt của bất kỳ dự án nào trước khi xác nhận.
4. Khi các dự án đã được thêm, thủy thủ hiển thị một thẻ cho phần còn lại: các tác vụ đang xếp hàng theo từng dự án, các tùy chọn lâu dài được viết lại thành chỉ dẫn, các tệp bí mật theo đường dẫn và mọi công việc còn đang dở dang.
5. Chọn **Bring these over** để đưa các tác vụ được giữ lại vào kho chờ, lưu các chỉ dẫn được giữ lại và bắt đầu chuyển bí mật cho mỗi tệp được giữ lại.

Nếu bạn chưa nêu thư mục, thuyền phó sẽ hỏi đường dẫn của nó trong một dòng và không bao giờ tìm kiếm trên ổ đĩa của bạn.

## Những gì được chuyển sang {#what-comes-over}

- **Dự án**: mỗi dự án đã đăng ký có một bản clone cục bộ sẽ trở thành một dự án trong Cài đặt → **Dự án**, với các cài đặt bàn giao, gộp và độ kỹ lưỡng được gợi ý dựa trên cách thiết lập của nó trong `kunchenguid/firstmate`.
  Một bản clone sạch có nơi lưu trữ dự án sẽ được clone mới vào thư mục dự án của bạn; một dự án không có nơi lưu trữ dự án hoặc có thay đổi chỉ ở cục bộ sẽ được liên kết tại chỗ, kèm một ghi chú nói rõ điều đó.
- **Tác vụ đang xếp hàng**: các mục đang xếp hàng trở thành tác vụ đã lên kế hoạch, giữ nguyên các phụ thuộc và ghi chú, còn các mục đang chờ bạn quyết định trở thành tác vụ lập kế hoạch hỏi bạn trên một thẻ.
- **Tùy chọn lâu dài**: các tùy chọn từ `data/captain.md` và phạm vi second-mate được đưa ra từng cái một để bạn chọn những gì trở thành chỉ dẫn cố định.
  Một tùy chọn cho phép tác nhân hành động mà không hỏi sẽ không bao giờ được chọn sẵn.
- **Tệp bí mật**: các tệp `.env` chỉ được đưa ra theo đường dẫn và không bao giờ được mở trong lúc chuyển.
  Mỗi tệp bạn đánh dấu sẽ bắt đầu một tác vụ riêng qua [Bí mật](/vi/secrets/), nơi bạn chọn giữ những khóa nào mà không tác nhân nào thấy được giá trị.

## Những gì ở lại {#what-stays-behind}

- **Công việc đang dở dang**: theo mặc định, các tác vụ đang hoạt động trong `kunchenguid/firstmate` ở lại đó để hai hệ thống không bao giờ cùng làm trên một nhánh hay một pull request cùng lúc.
  Khi một nhánh đã được đẩy lên mà không thiếu gì, bạn cũng có thể chọn tự dừng tác nhân đó và để Infinitary tiếp quản.
- **Lịch sử và báo cáo**: các tác vụ đã xong, kho lưu trữ cũ và báo cáo trước đây ở lại trong thư mục `kunchenguid/firstmate` của bạn.
- **Cơ chế không có tương đương**: trình theo dõi, backend phiên, nhóm worktree và chế độ vắng mặt được thay bằng cơ chế giám sát, bản sao làm việc và ứng dụng đồng hành của chính Infinitary.
- **Thư mục gốc trên máy tính khác**: các thư mục gốc second-mate từ xa truy cập qua SSH chỉ được nêu tên chứ không được đọc; hãy thêm máy tính đó trong [Các máy tính khác của bạn](/vi/your-other-computers/) để chuyển cả nó.

Việc ngừng dùng `kunchenguid/firstmate` hay xóa thư mục của nó luôn là bước của riêng bạn, sau khi công việc đang dở dang ở đó đã được gộp.

## Tắt quy trình này {#turning-the-runbook-off}

Quy trình **Chuyển từ kunchenguid/firstmate** được bật sẵn trong Cài đặt → **Quy trình**.
Hãy tắt nó ở đó nếu bạn không định chuyển từ `kunchenguid/firstmate`; xem [Quy trình](/vi/runbooks/).
