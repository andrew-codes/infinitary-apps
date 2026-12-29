---
title: Máy tính không có màn hình
description: Khởi động Infinitary bằng một lệnh trên máy chủ Linux hoặc một máy tính khác không có ai ngồi trước, để thuyền phó của bạn sống ở đó, và điều khiển thuyền phó từ máy Mac, máy tính Linux hoặc PC Windows của bạn.
---

Thuyền phó của bạn có thể sống trên một máy tính không có ai ngồi trước, chẳng hạn một máy chủ Linux bạn thuê hoặc đặt ở nhà.
Ở đó, Infinitary chạy không có cửa sổ, được khởi động bằng một lệnh.
Bạn điều khiển thuyền phó từ một máy tính khác: một máy Mac, một máy tính Linux hoặc một PC Windows.

Việc này gồm bốn bước trên máy tính không có màn hình, rồi hai bước trên máy tính kia của bạn:

1. Cài Infinitary ở đó.
2. Khởi động nó bằng một lệnh.
3. Cho máy tính kia của bạn vào.
4. Tạo một liên kết.
5. Dán liên kết vào Infinitary trên máy tính kia của bạn.
6. Kết nối một gói đăng ký từ máy tính kia của bạn.

Infinitary cũng có thể tự làm việc thiết lập này cho bạn.
Ở lần mở đầu tiên trên máy tính kia của bạn, chọn **Máy tính khác** và gõ địa chỉ bạn dùng với SSH cho máy tính không có màn hình, chẳng hạn `you@vps`.
Xem [Thiết lập trên máy tính khác](/vi/first-launch/#set-it-up-on-another-computer).
Trang này làm cùng việc thiết lập đó bằng tay, với các lệnh.

## Những gì bạn cần {#what-you-need}

- **Một máy tính Linux có bộ xử lý x64 hoặc ARM64 và systemd**, chẳng hạn Ubuntu hoặc Fedora.
  Trên Ubuntu 24.04 hoặc 26.04 và trên Fedora, gói cài đặt mang theo mọi thứ khác mà Infinitary cần ở đó.
- **Một tài khoản thông thường ở đó, không phải root.**
  Đăng nhập vào tài khoản đó qua SSH cho từng bước bên dưới.
- **Một mạng mà cả hai máy tính cùng ở trên.**
  Infinitary không bao giờ mở một máy tính ra internet, nên hãy đặt cả hai máy tính trên cùng một mạng riêng, chẳng hạn Tailscale, trừ khi chúng dùng chung một mạng cục bộ.
- **Infinitary trên máy tính kia của bạn, chưa được thiết lập.**
  Bạn tham gia thuyền phó từ lần mở đầu tiên của nó.
  Nếu bạn đã thiết lập một thuyền phó ở đó, xem [Nếu máy tính kia của bạn đã có thuyền phó](#if-your-other-computer-already-has-a-first-mate).
- **Một gói đăng ký AI.**
  Bạn đăng nhập vào gói đó từ máy tính kia của bạn ở bước cuối.
  Bạn có thể cài Claude Code từ máy tính kia trong Cài đặt → Trí tuệ.

## 1. Cài Infinitary {#1-install-infinitary}

Trên [trang tải xuống](https://getinfinitary.com/downloads/#linux), sao chép liên kết của gói cài đặt dành cho hệ thống của máy tính đó.
Sau đó, trên máy tính không có màn hình, tải gói xuống và cài đặt.
Trên Ubuntu:

```sh
curl -LO <the link you copied>
sudo apt install ./infinitary-*.deb
```

Trên Fedora, cài tệp .rpm theo cùng cách, bằng `sudo dnf install ./infinitary-*.rpm`.
Gói cài đặt cũng cài git và Xvfb, những thứ Infinitary cần để chạy ở đó.

Trên một hệ thống Linux x64 hoặc ARM64 khác, tải AppImage xuống và cho phép nó chạy bằng `chmod +x`.
Nó cần cài sẵn git, Xvfb và FUSE 2, cùng các thư viện mà máy tính để bàn có còn máy chủ thường thiếu, chẳng hạn GTK 3.
Ở bất cứ chỗ nào trang này ghi `infinitary`, hãy gõ đường dẫn của tệp AppImage thay vào.

## 2. Khởi động nó {#2-start-it}

Dưới tài khoản sẽ chạy thuyền phó của bạn, hãy chạy:

```sh
infinitary start-at-boot
```

Infinitary khởi động ngay bây giờ, không có cửa sổ, và khởi động lại mỗi khi tài khoản đó đăng nhập.
Lệnh này cho biết nơi đọc những gì Infinitary ghi ra.

Để Infinitary tiếp tục chạy sau khi bạn đăng xuất, và khởi động mỗi khi máy tính khởi động, lệnh này cũng có thể in ra một dòng để quản trị viên chạy một lần:

```sh
sudo loginctl enable-linger <your account>
```

Sau khi kết nối, bạn cũng có thể tìm thấy lệnh này trong **Cài đặt → Thiết bị** nếu máy tính vẫn cần quyền khởi động trước khi bạn đăng nhập.
Chọn **Chạy qua SSH** để chạy từ cửa sổ của bạn bằng khóa SSH của chính bạn.

Để kiểm tra Infinitary có đang chạy không, dùng `infinitary status`.

Nếu Infinitary báo cần Xvfb, hãy cài Xvfb bằng phần mềm của hệ thống, rồi chạy lại lệnh.
Nếu nó báo máy tính không có systemd cho người dùng này, `infinitary help run` liệt kê các cách khác để khởi động nó.

## 3. Cho máy tính kia của bạn vào {#3-let-your-other-computer-in}

Máy tính kia của bạn liên lạc với Infinitary qua cổng 47623.
Nếu tường lửa đang bật ở đó, hãy cho cổng đó vào một lần.
Với ufw, như trên Ubuntu:

```sh
sudo ufw allow 47623/tcp
```

Với firewalld, như trên Fedora:

```sh wrap
sudo firewall-cmd --permanent --add-port=47623/tcp && sudo firewall-cmd --reload
```

## 4. Tạo một liên kết {#4-make-a-link}

```sh
infinitary link
```

Lệnh in ra một liên kết, kèm dòng chữ “Paste this link into Infinitary on your other computer, at its first launch.”
Liên kết dùng được một lần, trong mười phút.
Chạy lại lệnh để có liên kết mới.

## 5. Tham gia từ máy tính kia của bạn {#5-join-from-your-other-computer}

1. Mở Infinitary trên máy tính kia của bạn lần đầu tiên.
   Thuyền phó của bạn hỏi nên hoạt động ở đâu.
2. Chọn **Máy đang chạy sẵn**.
3. Chọn **Dán liên kết**, dán liên kết và nhấn **Tiếp tục**.
4. Infinitary hỏi một lần có điều khiển thuyền phó của bạn từ đó không.
   Nhấn **Điều khiển từ đây**.

Máy tính kia của bạn giờ hiển thị thuyền phó của bạn.
Các thẻ, tác vụ và cuộc trò chuyện của thuyền phó vẫn ở trên máy tính không có màn hình.

Thay vì dùng liên kết, bạn có thể chọn **Tham gia bằng địa chỉ**, cũng dưới **Máy đang chạy sẵn**, và gõ địa chỉ bạn dùng để đăng nhập vào máy tính đó qua SSH, chẳng hạn `you@vps`.
Khi đó Infinitary tự xin một liên kết từ Infinitary đang chạy ở đó.
Từ một PC Windows, máy tính đó phải cho khóa SSH của bạn vào, vì PC Windows không hỏi mật khẩu.

## 6. Kết nối một gói đăng ký {#6-connect-a-subscription}

Sau đó cửa sổ ghi “Kết nối một tài khoản cho thuyền phó của bạn trên” kèm tên của máy tính đó, và “Việc đăng nhập thực hiện từ đây.”
Chọn nhà cung cấp của bạn và đăng nhập theo cách nhà cung cấp yêu cầu, trên máy tính bạn đang ngồi.
Khi một gói đăng ký có thể trả lời, ô tin nhắn mở ra và thuyền phó của bạn đã sẵn sàng.
Xem [Lần mở đầu tiên](/vi/first-launch/#connect-a-subscription).

## Nếu máy tính kia của bạn đã có thuyền phó {#if-your-other-computer-already-has-a-first-mate}

Khi một gói đăng ký đã trả lời trên một máy tính, máy đó không còn hiển thị lần mở đầu tiên nữa.
Để giữ thuyền phó đó và điều khiển cả thuyền phó trên máy tính không có màn hình, mở Cài đặt → **Thiết bị** và, dưới **Thêm một thuyền phó khác**, chọn **Dán liên kết** hoặc **Tham gia bằng địa chỉ**.
Xem [Giữ nhiều thuyền phó](/vi/your-other-computers/#keep-several-first-mates).

Để chỉ có một thuyền phó, hãy chuyển thuyền phó bạn đang có sang máy tính không có màn hình:

1. Thêm máy tính không có màn hình vào thuyền phó đó, như trong [Thêm một máy tính](/vi/your-other-computers/#add-a-computer).
2. Trên hàng của máy tính đó, bật [Chạy thuyền phó của bạn](/vi/your-other-computers/#move-your-first-mate).

Các tác vụ, thẻ và cuộc trò chuyện của thuyền phó đi theo nó.
Bạn đăng nhập lại vào các gói đăng ký của mình ở đó, và [Bí mật](/vi/secrets/) vẫn ở trên máy tính mà thuyền phó rời đi.

## Cập nhật {#update-it}

Cài gói mới theo cùng cách như ở bước 1.
Infinitary ở đó nhận ra phiên bản mới, dừng lại, và tự khởi động lại trên phiên bản đó.

Để cho phép cập nhật gói Ubuntu hoặc Fedora mà không cần mật khẩu, chọn **Chạy qua SSH** cạnh lệnh trên hàng cập nhật của máy tính chạy thuyền phó.
Kiểm tra tài khoản, địa chỉ và lệnh, nhập mật khẩu quản trị viên rồi chọn **Chạy lệnh**.
Bạn cũng có thể chạy lệnh sau một lần trên máy tính đó:

```sh
sudo /opt/infinitary/resources/updater/infinitary-allow-updates on
```

`infinitary help run` hiển thị cùng dòng lệnh này.
Sau đó, **Cập nhật** cho máy tính đó sẽ cài phiên bản mới mà không hỏi gì tại máy đó, và một máy tính bạn đã thêm sẽ tự cập nhật.

## Dừng {#stop-it}

```sh
infinitary start-at-boot --off
```

Lệnh này dừng Infinitary ở đó và ngăn nó khởi động lại.
Công việc đã lưu của thuyền phó vẫn ở trên máy tính đó.

## Khi có trục trặc {#when-something-goes-wrong}

Nếu Bí mật vẫn bị khóa khi thuyền phó khởi động trên Linux, một thẻ sẽ xuất hiện trong mỗi cửa sổ.
Cho đến khi bạn mở khóa, thủy thủ đoàn không thể dùng các bí mật đã lưu, các tài khoản đã đăng nhập trong Tích hợp hay khóa Google và MCP.
Với GNOME Keyring, hãy nhập mật khẩu chuỗi khóa trên thẻ, kể cả từ máy tính khác.
Với KWallet hoặc KeePassXC, hãy mở khóa kho ngay trên máy tính Linux.
Thẻ biến mất khỏi mọi cửa sổ ngay khi Bí mật mở được.

- **`infinitary link` báo “Infinitary is not running here, as this user.”**
  Khởi động nó như ở bước 2, dưới cùng tài khoản, rồi tạo lại liên kết.
- **Lệnh báo “Infinitary here controls your first mate on another computer.”**
  Máy tính đó đã tham gia một thuyền phó khác; hãy tạo liên kết trên máy tính kia thay vào.
- **Máy tính kia của bạn không liên lạc được với địa chỉ trong liên kết.**
  Kiểm tra rằng cả hai máy tính ở trên cùng một mạng riêng, và cổng 47623 đã được cho vào, như ở bước 3.
- **Infinitary đã dừng và bạn không biết tại sao.**
  `infinitary status` cho biết lý do lần dừng gần nhất, và nhật ký mà `infinitary start-at-boot` đã nêu tên cho biết phần còn lại.
- **Một tác vụ chờ macOS trên máy Mac không có ai ngồi trước.**
  macOS hỏi trên màn hình của chính máy Mac đó, và tác vụ nêu câu hỏi.
  Xem [macOS hỏi về tệp hoặc thư mục](/vi/troubleshooting/#macos-asks-about-files-or-folders).

Xem thêm [Các máy tính khác của bạn](/vi/your-other-computers/) và [Khắc phục sự cố](/vi/troubleshooting/).
