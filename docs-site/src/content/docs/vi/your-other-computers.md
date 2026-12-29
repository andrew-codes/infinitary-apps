---
title: Các máy tính khác của bạn
description: Thêm các máy tính khác của bạn để điều khiển thuyền phó từ bất kỳ máy nào trong số đó, để chúng chạy công việc của các dự án, và giữ một bản sao có thể tiếp quản.
---

Nếu tổ chức tắt quyền truy cập từ xa trên máy tính được quản lý, chỉ cửa sổ và dòng lệnh trên máy đó mới truy cập được thuyền phó và thủy thủ đoàn. Các thiết bị đã ghép đôi vẫn nằm trong danh sách và có thể kết nối lại khi hạn chế được gỡ bỏ.
Trên một máy tính như vậy, lần mở Infinitary đầu tiên chỉ đưa ra **Máy tính này**.

Thuyền phó của bạn sống trên một máy tính.
Các tác vụ, thẻ và cuộc trò chuyện của thuyền phó được giữ ở đó.
Từ bất kỳ máy tính nào bạn thêm, bạn có thể điều khiển thuyền phó, và bất kỳ máy tính nào bạn thêm cũng có thể chạy công việc của một dự án.

Bạn tìm thấy tất cả những điều này trong Cài đặt → **Thiết bị**, dưới **Thiết bị của bạn**.
Mở Cài đặt bằng ⌘, (Ctrl+, trên Linux và Windows).

## Máy tính nơi thuyền phó của bạn sống {#the-computer-where-your-first-mate-lives}

Hãy chọn một máy tính luôn bật càng nhiều càng tốt.
Các máy tính khác và điện thoại của bạn cần máy đó thức, với Infinitary đang mở.
Lần mở Infinitary đầu tiên hỏi thuyền phó của bạn nên hoạt động ở đâu: **Máy tính này**, **Máy tính khác** hoặc **Máy đang chạy sẵn** (xem [Lần mở đầu tiên](/vi/first-launch/)).
Bạn có thể [chuyển thuyền phó của bạn](#move-your-first-mate) sau này.

Khi máy đó ngủ hoặc ở ngoài tầm với:

- Máy tính khác hiển thị những gì nó thấy lần cuối, và ghi “Đã tắt thay đổi”.
  Tin nhắn bạn gõ ở đó không được gửi, và lời của bạn vẫn nằm trong ô tin nhắn cho đến khi máy tính kia trở lại.
- Tự động hóa chỉ chạy khi Infinitary đang mở ở đó và máy tính đang thức.
  Một lần chạy bị lỡ trong lúc đó sẽ diễn ra một lần khi máy trở lại.

## Sơ đồ thiết bị của bạn {#the-map-of-your-devices}

Dưới **Thiết bị của bạn**, Cài đặt → **Thiết bị** vẽ các thiết bị của bạn thành một sơ đồ.

<img class="picture-dark" src="/pictures/devices-map-dark.webp" alt="Sơ đồ trong Cài đặt, Thiết bị: Máy tính này, được đánh dấu Máy chính, ở giữa, với build-box, MacBook Air, iPhone và iPad xung quanh. Các đường nối ghi Đã kết nối, Ngoài tầm với và, màu cam, Không có Tailscale; thanh phía trên ghi Đã kết nối 3 trên 4 và 2 trên 5 dùng Tailscale cạnh Sơ đồ và Danh sách, và một chú giải bên dưới gọi tên từng đường nối." width="1056" height="486" />
<img class="picture-light" src="/pictures/devices-map-light.webp" alt="Sơ đồ trong Cài đặt, Thiết bị: Máy tính này, được đánh dấu Máy chính, ở giữa, với build-box, MacBook Air, iPhone và iPad xung quanh. Các đường nối ghi Đã kết nối, Ngoài tầm với và, màu cam, Không có Tailscale; thanh phía trên ghi Đã kết nối 3 trên 4 và 2 trên 5 dùng Tailscale cạnh Sơ đồ và Danh sách, và một chú giải bên dưới gọi tên từng đường nối." width="1056" height="486" />

Máy tính nơi thuyền phó của bạn sống nằm ở giữa, được đánh dấu **Máy chính**, với các máy tính khác và điện thoại của bạn xung quanh.
Sơ đồ hiển thị tối đa tám thiết bị mỗi lần; khi có nhiều hơn, **Trước** và **Tiếp** bên dưới sẽ lật trang.
Một đường nối nối mỗi thiết bị với máy ở giữa, và chữ trên đó cho biết kết nối ấy đang ra sao:

- **Đã kết nối**, trên một đường liền.
- **Đang kết nối**, trên một đường chấm.
- **Ngoài tầm với**, trên một đường đứt đoạn.
- **Đang đăng nhập**, trong khi thiết bị đó đăng nhập vào Tailscale.
- **Không có Tailscale**, màu cam, khi kết nối đó không thể dùng Tailscale (xem [Tailscale tích hợp](#built-in-tailscale)).

Một thiết bị có thể ghi thêm dưới tên của nó, chẳng hạn **Đang cập nhật**, **Đang khởi động lại**, **Đã kết nối · không nhận việc mới** khi nó cần một bản cập nhật trước khi nhận việc mới, hoặc **Cửa sổ đã kết nối · phần chạy việc chưa sẵn sàng** trong khi Infinitary đang mở ở đó và phần chạy việc của nó chưa khởi động.
Thanh phía trên sơ đồ đếm các thiết bị của bạn, chẳng hạn “Đã kết nối 3 trên 4” và “2 trên 5 dùng Tailscale”; số đếm thứ hai tính cả máy tính nơi thuyền phó của bạn sống.

Chọn một thiết bị để hiện hàng của nó bên dưới sơ đồ, với các chi tiết, các công tắc và trình đơn của nó.
Khi bạn mở Thiết bị, máy tính nơi thuyền phó của bạn sống được chọn sẵn.
Bất cứ khi nào trang này nhắc tới hàng của một máy tính, hãy chọn máy tính đó trước.

**Danh sách**, cạnh **Sơ đồ** ở góc trên bên phải, hiển thị mọi thiết bị cùng lúc, mỗi thiết bị kèm trạng thái bằng chữ, và giữ thiết bị bạn đã chọn.
Một cửa sổ quá hẹp cho sơ đồ sẽ hiển thị danh sách thay thế.
Bằng bàn phím, phím Tab đi tới **Sơ đồ**, **Danh sách** và các thiết bị; trên một thiết bị, các phím mũi tên chuyển sang thiết bị kế tiếp hoặc trước đó, và Enter chọn nó.

## Thêm một máy tính {#add-a-computer}

1. Trên máy tính nơi thuyền phó của bạn sống, mở Cài đặt → **Thiết bị**.
2. Nhấn **+ Một máy tính**.
3. Gõ địa chỉ của máy tính kia và nhấn **Thêm máy này**.

Thêm một máy tính bằng địa chỉ của nó là cách nên bắt đầu: khi đó máy tính nơi thuyền phó của bạn sống tự cập nhật cho máy kia và tự liên lạc với nó, không cần bạn đến máy đó sau khi thiết lập.
Hãy gõ địa chỉ bạn dùng với SSH cho máy tính kia, chẳng hạn `you@mini.local`.
Đăng nhập từ xa phải được bật ở máy đó; trên Linux là máy chủ SSH của nó.
Các máy tính trên cùng mạng được liệt kê dưới **Trên mạng này**, để bạn có thể chọn một máy.
Bạn cũng có thể nhờ thuyền phó thêm một máy tính, và thuyền phó sẽ đề xuất địa chỉ.

Trên một máy Mac hoặc máy tính Linux x64 hoặc ARM64 mới, lần mở Infinitary đầu tiên hiển thị địa chỉ cần gõ: hãy chọn **Máy đang chạy sẵn**, rồi **Thiết lập từ máy tính của thuyền phó**.
Nó hiển thị trước tiên địa chỉ mạng riêng của máy tính bạn đang dùng, chẳng hạn của Tailscale, rồi đến địa chỉ trên mạng cục bộ, mỗi địa chỉ kèm **Sao chép**.
Khi máy tính nơi thuyền phó của bạn sống thêm máy này, cửa sổ đó tự mở thuyền phó của bạn, miễn là trong đó chưa có gì được thiết lập.
Một cửa sổ mà bạn đã đăng nhập, đã thêm một dự án hoặc đã trò chuyện với thuyền phó của nó thì giữ thuyền phó riêng của nó, và một cửa sổ cạnh một Infinitary mà bạn tự khởi động từ Terminal cũng vậy.
Nếu Infinitary đang đóng trên máy tính đó khi nó được thêm, Infinitary sẽ mở thuyền phó của bạn vào lần khởi động tiếp theo, bất kể trong đó đã thiết lập gì.
Một PC Windows thì tham gia bằng **Dán liên kết**, cũng dưới **Máy đang chạy sẵn**.

Dưới ô địa chỉ, **Không thể bật Đăng nhập từ xa ở máy đó?** đưa ra hai cách khác.
Mỗi cách thêm một máy tính làm được những gì các công tắc phía trên chúng cho biết (xem [Thêm một máy tính chỉ nhận công việc](#add-a-computer-that-only-takes-work)).

**Dán một liên kết vào Infinitary ở máy đó**, khi bạn đang ngồi ở máy tính đó, hoặc đó là một PC Windows.
Sao chép liên kết, rồi mở Infinitary trên máy tính kia lần đầu tiên.
Khi thuyền phó của bạn hỏi nên hoạt động ở đâu, chọn **Máy đang chạy sẵn**.
Sau đó, dưới **Thuyền phó của bạn đang ở trên máy tính khác**, chọn **Dán liên kết**, dán vào và nhấn **Tiếp tục**.
Infinitary hỏi một lần có điều khiển thuyền phó của bạn từ đó không; hãy nhấn **Điều khiển từ đây**.

**Chạy một lệnh ở máy đó**, khi bạn có thể gõ trong Terminal ở máy đó nhưng Đăng nhập từ xa đang tắt.
Sao chép lệnh và chạy nó một lần trong Terminal trên máy tính kia, dưới tên người dùng sẽ chạy công việc của máy đó.
Lệnh này lấy Infinitary từ máy tính nơi thuyền phó của bạn sống, nên cả hai cần cùng một mạng.

Khi thuyền phó của bạn sống trên một PC Windows, **+ Một máy tính** chỉ đưa ra liên kết và lệnh.

Một liên kết hoặc lệnh chỉ dùng được một lần, trong mười phút, và bạn có thể nhấn **Dừng máy này** trước lúc đó.
Bạn cũng có thể tham gia từ máy tính kia: ở lần mở đầu tiên, chọn **Máy đang chạy sẵn**, rồi **Tham gia bằng địa chỉ**, và gõ địa chỉ của máy tính nơi thuyền phó của bạn sống.

## Điều khiển thuyền phó từ một máy tính khác {#control-your-first-mate-from-another-computer}

Khi một máy tính đã tham gia, mở Infinitary ở đó sẽ hiển thị thuyền phó của bạn.
Phía trên cửa sổ hiện tên của máy tính đó sau một chấm; đặt con trỏ lên chấm, hoặc di chuyển tới nó bằng Tab, để đọc “Đang điều khiển” kèm tên đó.
Các thẻ, tác vụ và cuộc trò chuyện của bạn vẫn ở trên máy tính nơi thuyền phó của bạn sống.

Mỗi máy tính có cài đặt Giao diện, Bàn phím và Bảng riêng, cũng như phím đọc chính tả, công tắc và mô hình giọng nói riêng.
Các chủ đề và phong cách nhạc riêng của bạn là ngoại lệ: mọi máy tính đều hiển thị cùng những chủ đề và phong cách đó, được giữ trên máy tính nơi thuyền phó của bạn sống, và mỗi máy tính vẫn tự chọn cái nó dùng và phát.
Khi bạn nhờ thuyền phó đổi một trong các cài đặt đó từ một máy tính, thuyền phó đọc và đổi cài đặt trên chính máy tính đó, trừ khi bạn nêu tên máy khác.
Các mục Cài đặt khác được đọc và thay đổi trên máy tính nơi thuyền phó của bạn sống.
Một bảng thay đổi cài đặt, như **Lô**, cũng hoạt động ở đó: cài đặt của thuyền phó thay đổi trên máy tính nơi thuyền phó sống, còn giao diện của máy tính bạn đang dùng thay đổi trên chính máy đó.
Trong Cài đặt → **Chung**, bạn có thể đổi **Khởi chạy khi đăng nhập** hoặc bật lại **Bảng của bạn** sau sự cố ngay cả khi không có cửa sổ nào mở trên máy tính đó.

Để dừng, mở Cài đặt → **Thiết bị** trên máy tính đó và nhấn **Rời khỏi**.
Để cắt một máy tính khỏi máy tính nơi thuyền phó của bạn sống, mở menu của nó, ba dấu chấm trên hàng của nó, và chọn **Gỡ bỏ**.
Một máy tính chỉ dùng để điều khiển thuyền phó cần một liên kết mới để quay lại.

## Điều khiển từ trình duyệt web {#control-from-a-web-browser}

Một trình duyệt bạn ghép nối hiển thị cùng cửa sổ như Infinitary, với các thẻ, tác vụ và cuộc trò chuyện của bạn.
Nó điều khiển thuyền phó của bạn như một máy tính khác.

1. Trên máy tính nơi thuyền phó của bạn sống, mở Cài đặt → **Thiết bị**.
2. Trong **Trình duyệt**, nhấn **Điều khiển từ trình duyệt web**.
3. Trên máy tính đó, nhấn **Mở**, hoặc sao chép liên kết vào một bản Chrome, Edge, Firefox hoặc Safari mới ở đó.
   Trên một thiết bị khác trong mạng Tailscale của bạn, quét mã hoặc mở liên kết thứ hai.

Mỗi liên kết chỉ dùng được một lần, trong mười phút.
Trình duyệt giữ một khóa không bao giờ rời khỏi nó, nên không cần liên kết nữa.

Để mở nó từ một thiết bị khác, bật **Tailscale tích hợp** trong Cài đặt → **Thiết bị** trên máy tính nơi thuyền phó của bạn sống, hoặc chạy ứng dụng Tailscale trên đó, và bật MagicDNS và HTTPS trong cài đặt DNS của Tailscale.
Sau đó nhấn **Lấy chứng chỉ**.
Chứng chỉ của Tailscale đưa tên máy tính đó vào nhật ký chứng chỉ công khai, mà ai cũng đọc được.
Khi Tailscale tích hợp đang bật, liên kết thứ hai dùng tên riêng của nó, bắt đầu bằng `infinitary-`.

Trên điện thoại, hoặc trong bất kỳ cửa sổ trình duyệt nào hẹp hơn 960 pixel, bạn thấy các màn hình của Infinitary trên iPhone: **Trang chủ**, **Tác vụ**, **Hoạt động** và **Bảng**, với Cài đặt ở trên cùng.
Vuốt một thẻ để xem thẻ tiếp theo.

Trình duyệt không có đọc chính tả, phím hiện thẻ phía trên ứng dụng khác hay bản cập nhật riêng.

Trình duyệt có thể thông báo cho bạn về thẻ mới và câu trả lời cho phản hồi của bạn, ngay cả khi trang của nó đã đóng.
Trong trình duyệt đó, mở Cài đặt → **Thiết bị**, nhấn **Bật thông báo** và cho phép khi trình duyệt hỏi.
Trên điện thoại, nút đó nằm trong Cài đặt → **Điện thoại này** → **Thông báo**.
Hàng của mỗi trình duyệt cho biết thông báo của nó có đang bật không và lần gần nhất một thông báo hiển thị.
Không có gì được gửi khi bạn đang dùng một máy tính hoặc trang hiển thị thuyền phó của bạn.
Trên iPhone hoặc iPad, trước tiên thêm trang vào Màn hình chính từ menu **Chia sẻ** của Safari, rồi ghép nối trang ở đó bằng một liên kết mới từ **Điều khiển từ trình duyệt web**.

Để cắt một trình duyệt, nhấn **Gỡ bỏ** trên hàng của nó; mọi thẻ mục nó đang mở dừng ngay lập tức.

## Giữ nhiều thuyền phó {#keep-several-first-mates}

Một máy tính có thể giữ nhiều thuyền phó, chẳng hạn thuyền phó của chính nó và một thuyền phó trên máy tính khác, và cửa sổ của nó hiển thị từng thuyền phó một.
Để thêm một thuyền phó, mở Cài đặt → **Thiết bị** và, dưới **Thêm một thuyền phó khác**, chọn **Dán liên kết** hoặc **Tham gia bằng địa chỉ**.
Các thuyền phó khác của bạn vẫn ở lại, và thuyền phó được giữ trên máy tính bạn đang dùng vẫn tiếp tục chạy.
Ở lần mở đầu tiên khi chưa có gì được thiết lập, việc tham gia sẽ thay thế thuyền phó riêng của máy tính bạn đang dùng, và câu hỏi trước khi tham gia cho biết điều nào sẽ xảy ra.
Một máy tính có thuyền phó riêng, hoặc chạy công việc cho một thuyền phó, chỉ điều khiển các thuyền phó mà nó thêm, và công việc của các thuyền phó đó không chạy ở đó.

Khi có nhiều hơn một thuyền phó, góc trên bên trái của cửa sổ ghi tên thuyền phó đang hiển thị.
Nhấn vào đó, hoặc ⌘I (Ctrl+I trên Linux và Windows), để chuyển: menu liệt kê từng thuyền phó và liệu thuyền phó đó có trả lời từ đây hay không, rồi đến **Thêm một thuyền phó khác** và **Quản lý thuyền phó**.
Mỗi thuyền phó bạn giữ mà đang không hiển thị sẽ gửi các thẻ của nó đến đây dưới dạng thông báo, mỗi thông báo mang tên thuyền phó của nó; nhấp vào một thông báo để hiển thị thuyền phó đó và thẻ của nó.

Hàng của mỗi thuyền phó trong Cài đặt → **Thiết bị** đều có **Rời khỏi**, dù nó có đang hiển thị hay không.
Rời khỏi thuyền phó đang hiển thị thì cửa sổ hiển thị thuyền phó bạn đã hiển thị trước nó.

## Đổi tên một máy tính {#rename-a-computer}

Mọi máy tính bạn thêm, điện thoại của bạn và máy tính nơi thuyền phó của bạn sống đều có thể mang một tên do bạn chọn.
Mở menu trên hàng của nó, ba dấu chấm, và chọn **Đổi tên**, hoặc nhờ thuyền phó đổi tên.
Gõ tên và nhấn Enter: mọi nơi trong Infinitary sau đó hiển thị tên này, và tên gốc của nó vẫn chọn được nó khi bạn yêu cầu.
Để trống tên để quay lại tên gốc.
Một tên mà thiết bị khác của bạn đang dùng sẽ bị từ chối.

## Chọn những gì một máy tính có thể làm {#choose-what-a-computer-can-do}

Mỗi máy tính trong danh sách có các công tắc dưới **Máy này làm được gì** trên hàng của nó trong Cài đặt → Thiết bị.
**Có thể điều khiển thuyền phó của bạn**: Infinitary mở ở đó hiện thuyền phó và các thẻ của nó.
Tắt nó, các cửa sổ của máy tính đó bị ngắt ngay; nó vẫn ở trong danh sách và vẫn chạy công việc.
**Có thể nhận công việc**: các tác vụ mới có thể bắt đầu ở đó.
Tắt nó, các tác vụ đã ở đó sẽ hoàn thành ở đó, không tác vụ mới nào bắt đầu ở đó, và các dự án của nó chạy trên máy tính nơi thuyền phó của bạn ở.
Tắt một công tắc sẽ hỏi trước, và tắt công tắc cuối cùng còn bật trong **Có thể điều khiển thuyền phó của bạn**, **Có thể nhận công việc** và **Có thể chạy thuyền phó của bạn** (bên dưới) sẽ hỏi có gỡ máy tính đó không.
Một công tắc mà máy tính không dùng được sẽ tắt và nói lý do: chẳng hạn điện thoại chỉ điều khiển.

Trong mọi cửa sổ điều khiển thuyền phó của bạn, máy tính chạy công việc có thêm hai công tắc:

- **Có thể chạy thuyền phó của bạn**: máy đó giữ một bản sao trực tiếp của thuyền phó, để có thể [tiếp quản](#take-over).
- **Chạy thuyền phó của bạn**: thuyền phó của bạn chạy ở đó.
  Chỉ một máy tính chạy thuyền phó, và máy tính đó luôn có thể điều khiển và chạy thuyền phó.
  Bật nó cho một máy tính khác để [chuyển thuyền phó của bạn](#move-your-first-mate) sang đó.

Không công tắc nào phải chờ công tắc khác.
Trên máy tính đang chạy thuyền phó của bạn, tắt **Chạy thuyền phó của bạn**, **Có thể chạy thuyền phó của bạn** hoặc **Có thể điều khiển thuyền phó của bạn** sẽ hỏi trước thuyền phó chuyển sang máy tính nào.

### Khung giờ một máy tính nhận công việc {#the-hours-a-computer-takes-work}

Dưới **Có thể nhận công việc**, mỗi máy tính chạy công việc, kể cả máy tính nơi thuyền phó của bạn ở, cho biết khi nào nó nhận công việc ứng dụng tự gửi cho nó: bất kỳ lúc nào, hoặc chỉ trong khung giờ bạn đã đặt cho nó.
**Đổi khung giờ** mở chúng ngay tại chỗ: chọn các ngày, một giờ **Từ** và một giờ **Đến** cho mỗi khung giờ, rồi nhấn **Lưu khung giờ**; giờ kết thúc trước giờ bắt đầu sẽ kéo qua nửa đêm.
**Bất kỳ lúc nào** xóa chúng.
Bạn cũng có thể nói với thuyền phó của bạn, bằng lời của chính bạn, khi nào một máy tính nên nhận công việc, và thuyền phó sẽ đặt đúng khung giờ đó theo lời bạn.

Ngoài khung giờ của nó, ứng dụng không gửi tác vụ mới nào cho máy tính đó: ứng dụng chọn một máy tính khác, hoặc tác vụ chờ và cho biết khi nào khung giờ của máy tính đầu tiên bắt đầu.
Công việc đã ở đó khi khung giờ của nó kết thúc sẽ chuyển sang một máy tính khác khi hết lượt, hoặc tạm dừng cho đến khi khung giờ bắt đầu lại.
Một tác vụ bạn gửi đến một máy tính theo tên, hoặc bắt đầu bằng **Bắt đầu ngay**, vẫn được gửi đi vào bất kỳ lúc nào và tiếp tục chạy ở đó cho đến khi xong.

### Thêm một máy tính chỉ nhận công việc {#add-a-computer-that-only-takes-work}

**+ Một máy tính** hiện cùng hai công tắc đó dưới **Máy này làm được gì**, cả hai đều bật, phía trên địa chỉ, liên kết và lệnh.
Để thêm một máy tính chỉ chạy công việc của các dự án của bạn, hãy tắt **Có thể điều khiển thuyền phó của bạn** ở đó, rồi thêm nó bằng địa chỉ, một liên kết hoặc một lệnh.
Để thêm một máy chỉ điều khiển thuyền phó của bạn, hãy tắt **Có thể nhận công việc** thay vào đó.
Bạn không thể tắt cả hai: tắt công tắc còn đang bật sẽ bật công tắc kia.

Máy tính tham gia chỉ với những gì bạn đã chọn, không hơn.
Liên kết của nó nói rõ điều này ở nơi bạn dán, và **Nhận công việc cho thuyền phó** thay cho **Điều khiển từ đây**; lệnh nói rõ trong Terminal; Hoạt động nói rõ khi nó tham gia.
Một máy tính đã có thuyền phó riêng chỉ có thể tham gia để điều khiển thuyền phó của bạn, nên một liên kết chỉ nhận công việc sẽ không dùng được ở đó.
Việc thuyền phó của bạn có chuyển sang máy tính đó hay không không được chọn ở đây: khi máy đã tham gia, bạn chọn điều đó trên hàng của nó.
Bạn cũng có thể nhờ thuyền phó một máy tính chỉ nhận công việc; thẻ của nó mở **+ Một máy tính** với công tắc đó đã tắt sẵn.

## Một máy tính chạy công việc {#a-computer-that-runs-work}

Bất kỳ máy tính nào bạn thêm cũng có thể chạy công việc của một dự án, không cần mở cửa sổ nào ở đó.
Máy đó đăng nhập vào các gói đăng ký riêng của nó, và một tác vụ chạy ở đó chỉ dùng những gói đó.
Hãy đăng nhập cho máy đó vào một gói đăng ký trong Cài đặt → **Trí tuệ**, nơi các đăng nhập của mỗi máy tính nằm trong một thẻ mang tên máy.
Sau đó giao cho nó một dự án.

Trong Cài đặt → **Dự án**, mở một dự án và đặt **Chạy trên**: **Tự động**, **Máy tính này**, tức là máy tính nơi thuyền phó của bạn sống, hoặc một trong **Máy tính của bạn**.
Khi máy tính đó ở ngoài tầm với, các tác vụ của dự án sẽ chờ, và không bao giờ chạy trên máy tính nơi thuyền phó của bạn sống thay thế.

Một dự án chỉ có trên máy tính nơi thuyền phó của bạn sống cũng có thể chạy trên các máy tính khác của bạn.
Infinitary gửi cho máy tính đó lịch sử của dự án, và công việc của mỗi tác vụ quay về để hợp nhất vào thư mục của dự án.

Khi ứng dụng chọn máy tính cho một tác vụ, các chỉ dẫn cố định của bạn có thể nói máy nào nhận công việc, chẳng hạn “chạy công việc hóa đơn trên iMac” hoặc “đừng dùng khi tôi đang dùng nó”.
Ứng dụng đọc chúng khi tác vụ bắt đầu, và tác vụ sẽ chờ trong lúc một chỉ dẫn tạm thời không cho công việc mới chạy trên một máy tính.
Ứng dụng chỉ làm theo chỉ dẫn về việc có người đang dùng máy tính khi một trong các mô hình của chính bạn đưa ra lựa chọn, không phải **Jev** hay một mô hình quyết định khác.
Máy tính Linux không biết được có ai đang dùng nó hay không.
Một tác vụ bạn bắt đầu bằng **Bắt đầu ngay** vẫn bắt đầu.
Cài đặt → **Thiết bị** trích dẫn chỉ dẫn trên hàng của từng máy tính, và **Hoạt động** của tác vụ cho biết nó đã theo chỉ dẫn nào.
Khung giờ của một máy tính là cài đặt riêng của nó, đã mô tả ở trên; một chỉ dẫn có nêu giờ không đặt khung giờ đó.
Công việc đang chạy vẫn ở yên khi có người bắt đầu dùng máy tính của nó.
Khung giờ của máy tính vẫn có thể chuyển hoặc tạm dừng nó, và một lượt chạy nặng đã chờ 30 phút trong hàng vẫn có thể chuyển nó đi.
Một tác vụ bạn đã đặt lên một máy tính hoặc giữ lại trên máy đó sẽ ở yên, và tác vụ mà bạn đã hủy việc chuyển đi sau khi khung giờ của máy tính kết thúc cũng vậy.
Khi một chỉ dẫn yêu cầu điều gì đó về các máy tính của bạn mà không gì có thể làm theo, chẳng hạn một máy nhận bao nhiêu tác vụ, thuyền phó của bạn sẽ cho bạn biết.

Một máy tính cũng có thể chạy công việc dưới tên một người dùng khác trên máy tính nơi thuyền phó của bạn sống.
Nhấn **+ Chạy dưới tên người dùng khác** để tạo lệnh của nó.

Gỡ bỏ một máy tính chạy công việc sẽ mang công việc chưa gộp của nó về trước.

Một máy tính Linux đã tham gia chạy Infinitary từ một gói cài đặt có thể tự cập nhật nếu nó chạy được một bản sao mà không cần tắt sandbox.
Khi đó Thiết bị ghi rằng máy chạy một bản sao Infinitary riêng.
Gói cài đặt và lệnh `infinitary` vẫn ở phiên bản đã cài; gỡ bỏ máy tính sẽ xóa bản sao và để lại gói cài đặt.
Một máy tính không giữ được bản sao riêng vẫn cần một cú nhấp và mật khẩu tài khoản để cập nhật gói Ubuntu.

**Khởi động lại Infinitary** trên hàng của một máy tính sẽ khởi động lại Infinitary ở đó, như khi thoát rồi mở lại, mà không thay đổi gì ở đó.
Công việc của thủy thủ đoàn máy đó được lưu trước, tối đa một phút, và **Khởi động lại sau** để việc khởi động lại diễn ra trong lúc lưu.
Một máy tính bạn đã thêm bằng địa chỉ sẽ khởi động lại qua SSH của bạn, cách này vẫn hoạt động ngay cả khi Infinitary ở đó bị treo.
Thuyền phó cũng có thể khởi động lại một máy khi bạn yêu cầu.

Thuyền phó biết những máy tính nào của bạn nó liên lạc được bằng khóa SSH của bạn: những máy bạn đã thêm bằng địa chỉ.
Một máy tính mà Infinitary phải tự cho khóa của mình vào bằng mật khẩu thì không nằm trong số đó.
Trên một trong các máy đó, thuyền phó dùng trước các thao tác trong Cài đặt như cập nhật hoặc khởi động lại.
Với một bước không có thao tác nào đảm nhận, chẳng hạn đọc một nhật ký ở đó, thuyền phó bắt đầu một tác vụ trên máy tính nơi nó sống, tác vụ này làm đúng bước đó qua SSH của bạn và không động đến mọi thứ khác ở đó.

## Giữ máy tính thức khi đang làm việc {#keep-a-computer-awake-while-it-works}

Khi đội của bạn làm việc trên một máy tính, Infinitary giữ máy tính đó không ngủ khi rảnh, miễn là nó đang cắm sạc.
Điều này gồm cả một lệnh mà đội của bạn để chạy nền, cho đến khi lệnh đó kết thúc.
Khi chạy pin, nó ngủ như thường lệ.
Màn hình vẫn có thể tắt, và gập nắp máy xách tay vẫn khiến nó ngủ.
Hàng của mỗi máy tính trong Cài đặt → **Thiết bị** cho biết nó làm gì, như **Luôn thức khi đang làm việc** hoặc **Ngủ như thường lệ: đang chạy pin**, và trích chỉ dẫn cố định đã quyết định, nếu có.
Để thay đổi, hãy nói với thuyền phó của bạn, ví dụ "Cho MacBook của tôi ngủ sau 10 giờ tối" hoặc "Giữ Mac mini thức kể cả khi chạy pin", và giữ điều đó làm chỉ dẫn cố định.
Một máy tính Linux có màn hình nền không cho cách nào để ngăn ngủ và cũng không có `systemd-inhibit` thì không thể được giữ thức, và hàng của nó nói vậy.

## Để các lượt chạy nặng chờ đến lượt {#let-heavy-runs-wait-their-turn}

Các lượt chạy nặng của thủy thủ đoàn, như cài đặt, build và bộ kiểm thử, bắt đầu ngay trên mọi máy tính trừ khi bạn bật **Bộ điều phối tài nguyên hệ thống** của máy đó.
Bật nó trong Cài đặt → **Thiết bị**, dưới **Khi đang làm việc** trên hàng của máy đó, và các lượt chạy nặng của máy sẽ chờ đến lượt để máy còn đủ bộ xử lý và bộ nhớ.
Khi đó hồ sơ tác vụ cho thấy lượt chạy đang chờ đến lượt, và nó tự bắt đầu khi có chỗ.
Tắt nó khi có lượt chạy đang chờ sẽ hỏi trước và cho biết bao nhiêu lượt bắt đầu ngay.
Các lượt chạy đang diễn ra vẫn tiếp tục trong cả hai trường hợp.
Sau bản cập nhật bổ sung nó, máy tính nào có thủy thủ đoàn đang có lượt chạy chờ hoặc đang chạy thì vẫn giữ nó bật; các máy còn lại bắt đầu với nó tắt.

Khi một máy tính khác có thể nhận công việc đó ngay, nó không phải chờ hàng giờ.
Sau khi một lượt chạy đã chờ 30 phút, ứng dụng chuyển tác vụ của nó sang một máy tính nhận công việc, đang trong khung giờ của mình, không có lượt chạy nặng nào và còn chỗ cho nó, trừ khi bạn đã chọn hoặc giữ máy tính của tác vụ hay chỉ dẫn của bạn nói khác.
Tác vụ chuyển khi hết lượt, lượt chạy của nó giữ nguyên chỗ trong hàng chờ, và **Hoạt động** của tác vụ cho biết nó đã chờ bao lâu và chuyển đến đâu.

## Dung lượng đĩa trên một máy tính chạy công việc {#disk-space-on-a-computer-that-runs-work}

Hoạt động cảnh báo một lần khi một ổ đĩa đầy nhanh đến mức sẽ hết chỗ trong vòng hai giờ hoặc còn trống dưới 20 GiB, ngay cả khi thủy thủ đoàn đang nghỉ.
Thuyền phó liên hệ với thủy thủ có tác vụ đang ghi tệp đó, hoặc hỏi bạn khi thủy thủ đoàn không xử lý được.
Một cảnh báo không ngăn các tác vụ mới bắt đầu.
Khi đĩa chứa công việc của một tác vụ còn trống dưới 10 GiB, máy tính của nó, nếu đã bật Bộ điều phối tài nguyên hệ thống, chỉ chạy một lượt chạy nặng mỗi lần trên đĩa đó, như cài đặt, build hoặc kiểm tra, để đĩa nhỏ vẫn làm xong việc; các lượt đang chạy vẫn tiếp tục.
Hồ sơ tác vụ cho thấy lượt chạy đang chờ đến lượt là đang chờ dung lượng đĩa, kèm dung lượng trống, và nó tự bắt đầu khi lượt chạy trước kết thúc hoặc đĩa có thêm chỗ.
Nếu dung lượng trống xuống dưới 10 GiB trên máy Mac, Infinitary có thể tạm dừng một chương trình của tác vụ có tệp cứ lớn dần và sẽ làm đầy đĩa trong vòng 30 phút.
Hoạt động và hồ sơ tác vụ cho bạn biết chương trình nào đã tạm dừng. Các tác vụ khác vẫn tiếp tục chạy, và một ổ đĩa sắp đầy nhưng ổn định thì không làm tạm dừng gì cả.
Thủy thủ có thể kết thúc hoặc tiếp tục chương trình đã tạm dừng. Infinitary không bao giờ tự động cho nó chạy tiếp.

## Chuyển một tác vụ sang máy tính khác {#move-a-task-to-another-computer}

Một tác vụ đã bắt đầu có thể chuyển sang một máy tính khác chạy công việc.
Mở hồ sơ của nó và nhấn **Chuyển sang một máy tính**, rồi chọn nơi nó sẽ đến.
Tác vụ giữ nguyên mã, nhánh, tệp và hồ sơ của nó.
Tác vụ chuyển đi khi thủy thủ của nó làm xong việc đang làm; cho đến lúc đó bạn có thể nhấn **Hủy chuyển**.

Khi máy tính mà một tác vụ đang chạy trên đó bị tắt hoặc ở ngoài tầm với, **Chuyển sang một máy tính** vẫn hoạt động.
Khi đó tác vụ tiếp tục từ commit mới nhất mà máy tính nơi thuyền phó của bạn sống đã mang về từ máy đó.
Trước khi bạn chuyển, một dòng bên dưới các máy tính nêu tên commit đó, cho biết nó được mang về cách đây bao lâu, và liệt kê những gì ở lại trên máy tính kia: các commit sau commit đó, các chỉnh sửa chưa được commit, các tệp git không theo dõi, và các tệp trong những thư mục tác vụ của nó ở đó.
Nhấn **Chuyển mà không có phần đó** để tiếp tục cùng tác vụ ấy, với các thẻ và nhánh của nó, trên máy tính bạn chọn, trong một cuộc trò chuyện mới được cho biết những gì có thể còn thiếu.
Một lần chuyển đang chờ thủy thủ của nó khi máy tính đó ra ngoài tầm với sẽ đưa ra **Chuyển mà không có phần đó** cạnh **Hủy chuyển**, và một lần chuyển mà máy tính vẫn kết nối nhưng không trả lời gì suốt 15 phút cũng vậy.
Khi máy tính kia trở lại, nó ngừng làm tác vụ đó và lưu công việc chưa gộp của nó trên máy tính nơi thuyền phó của bạn sống.

## Tệp trên một máy tính khác {#files-on-another-computer}

Một thủy thủ có thể sao chép một tệp từ một máy tính khác của bạn vào tác vụ của mình, để đọc.
Thủy thủ chỉ đọc: không có gì được ghi lên máy tính khác.
Mỗi bản sao thêm một dòng vào Hoạt động của tác vụ, nêu tên tệp và máy tính mà tệp đến từ đó.

## Chuyển thuyền phó của bạn {#move-your-first-mate}

Bạn có thể chuyển thuyền phó, giữ một bản sao hoặc chọn một trong hai thuyền phó mà không cần mở cửa sổ trên máy tính nơi thuyền phó ở.
Nếu máy tính bạn đang dùng chạy công việc, bạn có thể chuyển thuyền phó sang đó. Cửa sổ sẽ theo thuyền phó sau khi chuyển.
Bật **Chạy thuyền phó của bạn** trên hàng của một máy tính chạy công việc để chuyển thuyền phó của bạn sang đó.
Trước tiên, một danh sách hiển thị bất cứ điều gì cản trở, và chỉ **Chuyển ngay** mới bắt đầu việc chuyển.
Danh sách cũng kiểm tra rằng các thiết bị khác của bạn có thể kết nối tới thuyền phó ở đó: máy tính đó lắng nghe một lát ở từng địa chỉ nó sẽ đưa cho chúng, và máy tính nơi thuyền phó của bạn sống gọi tới đó.
Khi Tailscale tích hợp đang bật ở đó, máy đó cũng lắng nghe trên Tailscale, và máy tính nơi thuyền phó của bạn sống thử địa chỉ đó qua Tailscale tích hợp của chính nó; khi một địa chỉ phản hồi, danh sách nêu địa chỉ đó và cho biết nếu nó phản hồi qua Tailscale.
Khi không địa chỉ nào phản hồi, danh sách nêu từng địa chỉ và lý do, và **Chuyển ngay** vẫn tắt; nếu tường lửa của máy tính đó có thể chặn thiết bị của bạn, danh sách hiển thị lệnh cho phép chúng vào.
Nếu bạn biết một địa chỉ khác của máy tính đó, chẳng hạn như một cổng được chuyển tiếp, hãy chọn **Nhập địa chỉ khác**, nhập địa chỉ rồi chọn **Kiểm tra**.
Nếu máy tính mới phản hồi tại địa chỉ đó, các thiết bị của bạn sẽ thử địa chỉ này trước sau khi chuyển.
Trên máy Mac mà macOS chưa cho phép Infinitary dùng mạng cục bộ của bạn, danh sách nói điều đó và chỉ nơi cho phép: Cài đặt hệ thống › Quyền riêng tư & Bảo mật › Mạng cục bộ.
Các máy tính, cửa sổ và điện thoại khác đang kết nối của bạn cũng gọi tới đó, mỗi thiết bị qua Tailscale tích hợp của chính nó khi đang bật, và danh sách nêu tên những thiết bị đã tới được; thiết bị không tới được hiện dưới dạng cảnh báo kèm từng địa chỉ nó đã thử, và **Chuyển ngay** vẫn dùng được, vì sau khi chuyển bạn có thể tới thuyền phó bằng đường khác.
Danh sách cũng có **Khởi chạy thuyền phó khi đăng nhập vào Mac mini**, với tên của máy tính đó, và mục này bật sẵn trừ khi bạn bỏ chọn.
Khi thuyền phó đến nơi, Hoạt động cho biết nó có khởi chạy khi đăng nhập ở đó hay không; bạn có thể đổi sau bằng **Khởi chạy khi đăng nhập** trong Cài đặt → **Chung** trong bất kỳ cửa sổ nào điều khiển thuyền phó.
Khi thuyền phó đã chạy ở đó, máy tính đó có thể điều khiển và chạy thuyền phó của bạn.
Máy tính mà thuyền phó rời đi vẫn tiếp tục nhận công việc, và vẫn bật **Có thể điều khiển thuyền phó của bạn** và **Có thể chạy thuyền phó của bạn**, trừ khi bạn đã tắt một trong hai để bắt đầu việc chuyển.
Máy đó giữ các gói đăng ký và các lần đăng nhập khác mà thuyền phó đã có ở đó, nên nó nhận công việc mà không cần bạn đăng nhập lại.
Để mang theo [Bí mật](/vi/secrets/#when-your-first-mate-moves), hãy xác nhận trên máy tính cũ hoặc trên máy Mac hay PC Windows mà bạn đang dùng để duyệt. Trên máy tính mới, chỉ cần đăng nhập vào những gói thuê bao còn thiếu.
Những gì máy tính đó đã chạy cho bạn trở thành của thuyền phó: các gói đăng ký, các lần đăng nhập khác và các nhiệm vụ của nó, nên nó vẫn là một máy tính trong danh sách của bạn.
Nếu thuyền phó đã chuyển sang đó ở một phiên bản trước, nó làm điều tương tự ở lần khởi động đầu tiên sau khi cập nhật, và Hoạt động báo một lần; nếu không làm được, hàng của máy tính đó trong Cài đặt → **Thiết bị** sẽ báo, công việc của nó vẫn chạy như trước, và thuyền phó thử lại sau lần cập nhật tiếp theo.
Khi danh sách cho biết một máy tính thiếu dung lượng đĩa mà việc chuyển cần, **Tìm dung lượng để giải phóng** dưới dòng đó sẽ nhờ thuyền phó tìm ở đó; thẻ của thuyền phó liệt kê những gì có thể xóa, và không có gì bị xóa trừ khi bạn chọn.

## Giữ một bản sao trên máy tính khác {#keep-a-copy-on-another-computer}

Một máy tính chạy công việc có thể giữ một bản sao trực tiếp của hồ sơ thuyền phó.
Nếu sau đó máy tính nơi thuyền phó của bạn sống bị mất, hoặc ở ngoài tầm với quá lâu, máy tính đó có thể [tiếp quản](#take-over).

1. Trong bất kỳ cửa sổ nào điều khiển thuyền phó, mở Cài đặt → **Thiết bị** và chọn máy tính sẽ giữ bản sao.
2. Bật **Có thể chạy thuyền phó của bạn** trên hàng của nó.

Máy đó tạo một bản sao đầy đủ, rồi nhận từng thay đổi mà thuyền phó lưu.
Dưới công tắc đó, hàng của nó cho biết bản sao đang ở đâu, chẳng hạn **Bản sao đã đồng bộ** hoặc **Bản sao đang bắt kịp · 3 thay đổi**, và khi máy ở ngoài tầm với, **Bản sao từ** một thời điểm.
Bạn có thể giữ bản sao trên nhiều máy tính.

Bản sao chứa các tác vụ, thẻ, cuộc trò chuyện, kiến thức và tự động hóa của thuyền phó.
Máy tính đó không bao giờ mở bản sao cho đến khi nó tiếp quản.
Tự bản thân bản sao không chứa dự án, đăng nhập hay Bí mật nào của bạn:

- Khi máy tiếp quản, mỗi dự án được clone lại từ nơi lưu trữ dự án.
  Một dự án chỉ được giữ trên máy tính đã mất sẽ bắt đầu ở đó trống rỗng.
- **Sẵn sàng tiếp quản**, dưới công tắc, liệt kê những gì máy tính đó vẫn cần, chẳng hạn một đăng nhập riêng vào từng gói đăng ký mà thuyền phó dùng, và vào nơi lưu trữ các dự án của bạn.
  Mỗi mục có một nút, chẳng hạn **Đăng nhập vào GitHub ở đó**, để bắt đầu việc đăng nhập đó từ cửa sổ này.
- **Giữ Bí mật ở đó**, trong cùng danh sách, giữ Bí mật của bạn cùng bản sao khi bạn xác nhận trên chính máy tính đó.
  Xem [Bí mật](/vi/secrets/#when-your-first-mate-moves).

Tắt **Có thể chạy thuyền phó của bạn**, hoặc **Ngừng giữ bản sao** trong danh sách đó, sẽ kết thúc việc giữ bản sao, và máy tính đó xóa bản sao của mình khi nó trong tầm với.

Trước một lần gộp, một lần đẩy lên hoặc một lần dùng bí mật, thuyền phó chờ cho đến khi mọi bản sao trong tầm với có đủ mọi thay đổi cho đến lúc đó.
Nhờ vậy một máy tính tiếp quản biết những gì đã được làm, và không làm lại.

## Tiếp quản {#take-over}

Khi máy tính đang chạy thuyền phó của bạn ở ngoài tầm với, một máy tính có thể chạy thuyền phó của bạn có thể tiếp quản: thuyền phó của bạn khởi động ở đó từ bản sao của máy.
Không có gì tự tiếp quản, và không có bộ hẹn giờ nào quyết định: chỉ cú nhấp của bạn mới quyết định.

Mở Infinitary trên một máy tính có thể chạy thuyền phó của bạn, và mở Cài đặt → **Thiết bị**.
Nếu máy tính đó không thể điều khiển thuyền phó của bạn, **Tiếp quản** sẽ hiện ở giữa cửa sổ của nó.
Nếu cửa sổ của nó đang hiện một thuyền phó khác, **Tiếp quản** sẽ hiện trên dòng của thuyền phó mà nó không thể điều khiển, trong menu ở đầu cửa sổ và trong Cài đặt → **Thiết bị**.
Dưới **Đang điều khiển**, **Tiếp quản** cho biết bản sao này từ lúc nào, và liệu máy tính của thuyền phó có báo rằng nó sắp ngủ hoặc rằng Infinitary đã thoát ở đó hay không.
Nó cũng liệt kê từng bản sao khác, đánh dấu **có thể mới hơn** khi bản sao đó có thể chứa nhiều thay đổi hơn.
Nếu có một bản sao mới hơn trong tầm với, máy tính bạn đang dùng lấy bản sao đó về trước.

1. Nhấn **Tiếp quản**.
2. Nhấn **Tiếp quản** lần nữa để xác nhận, hoặc **Ở lại** để giữ mọi thứ như cũ.
3. Trên máy Mac, xác nhận bằng Touch ID hoặc mật khẩu của bạn; trên PC Windows, bằng Windows Hello hoặc mật khẩu Windows của bạn.

Thuyền phó của bạn sau đó khởi động trên máy tính bạn đang dùng, và giờ máy này chạy thuyền phó của bạn.
Các máy tính khác và điện thoại của bạn tự tìm thấy thuyền phó ở đó, không cần liên kết mới.
Một thẻ ở đó hỏi từng đăng nhập mà máy còn thiếu, và bạn thêm lại Bí mật của mình trừ khi máy đã giữ chúng.

Điện thoại của bạn cũng có thể yêu cầu một máy tính tiếp quản.
Khi máy tính nơi thuyền phó của bạn sống ở ngoài tầm với, hãy chạm vào dòng dưới thanh trên cùng của điện thoại báo điều đó, hoặc mở Cài đặt của điện thoại và chạm tên máy tính đó.
Điện thoại đưa ra **Tiếp quản** cho từng máy tính có thể chạy thuyền phó của bạn, rồi yêu cầu Face ID hoặc mật mã của bạn.

### Nếu máy tính đã mất quay lại {#if-the-lost-computer-comes-back}

Khi máy tính đã mất quay lại, nó ngừng chạy thuyền phó của bạn và thay vào đó giữ một bản sao.
Dưới **Đã nhường quyền**, Cài đặt → **Thiết bị** của máy đó liệt kê những gì nó đã lưu sau bản sao, những thứ chưa bao giờ đến được thuyền phó của bạn.
Máy đã để riêng hồ sơ đó, và không có gì mở lại nó.
Để lấy lại dung lượng, hãy xóa nó dưới **Bản sao cũ từ một lần chuyển** trong Cài đặt → **Chung**.

Nếu cả hai máy tính đều nói rằng chúng chạy thuyền phó của bạn, Cài đặt → **Thiết bị** hỏi dưới **Hai thuyền phó**: **Giữ bản này**, hoặc giữ bản kia.
Trong cửa sổ khác, mỗi nút ghi tên máy tính bạn sẽ giữ.
Các lần gộp, lần đẩy lên và lần dùng bí mật sẽ chờ cho đến khi bạn chọn, và bản bạn không giữ sẽ ngừng chạy thuyền phó của bạn và giữ một bản sao của bản kia.

## Cách các máy tính tìm thấy nhau {#how-computers-find-each-other}

Trên máy tính nơi thuyền phó của bạn sống, Cài đặt → **Thiết bị** hiển thị **Cách các thiết bị khác tìm thấy máy tính này**: **Trên mạng này** và **Trên mạng riêng của bạn**.
**Qua internet** ghi “Không bao giờ. Infinitary không mở máy tính này ra internet.”
Để điều khiển thuyền phó từ nơi khác, hãy đặt cả hai máy tính trên cùng một mạng riêng.

### Kết nối thuyền phó ở địa chỉ khác {#reach-your-first-mate-at-another-address}

Một máy tính có thể chuyển một cổng của nó sang máy khác, như một PC Windows chuyển cho hệ thống Linux chạy trên nó.
Khi đó thuyền phó trả lời ở một địa chỉ mà chính máy tính của nó không biết.
Trên máy tính điều khiển nó, khi nó ngoài tầm với, mở Cài đặt → **Thiết bị** và nhấn **Kết nối … ở địa chỉ khác** dưới hàng của nó.
Nhập địa chỉ, hoặc địa chỉ và cổng, rồi nhấn **Thử**.
Infinitary chỉ giữ địa chỉ nếu thuyền phó trả lời ở đó bằng khóa của chính nó, rồi kết nối ở đó.
Sau đó thuyền phó đưa địa chỉ này cho các thiết bị khác của bạn sau địa chỉ của chính nó, trong **Địa chỉ thiết bị của bạn đã đưa**, nơi **Gỡ bỏ** bỏ nó đi.

## Tailscale tích hợp {#built-in-tailscale}

Bạn cũng có thể đưa một máy tính chạy Infinitary tham gia trực tiếp vào mạng Tailscale của mình mà không cần cài ứng dụng Tailscale riêng trên máy đó. Mở **Cài đặt → Thiết bị** và bật **Tailscale**, rồi đăng nhập trên trang của Tailscale. Từ máy tính nơi thuyền phó của bạn sống hoặc bất kỳ máy tính điều khiển nào, bạn cũng có thể bật, đăng nhập và đăng xuất Tailscale tích hợp ngay trên hàng riêng của từng máy tính đã kết nối trong **Cài đặt → Thiết bị**.
Trên máy tính điều khiển thuyền phó của bạn, công tắc của máy tính bạn đang dùng nằm trên hàng riêng của nó trong **Thiết bị của bạn**, với tiêu đề **Tailscale trên máy tính này**. Nó vẫn ở đó khi máy tính nơi thuyền phó của bạn sống ngoài tầm với, trên riêng hàng đó.

**Thiết bị của bạn** cho biết thiết bị nào của bạn đang dùng Tailscale. Mỗi đường nối giữa hai thiết bị hiện **Không có Tailscale** màu cam khi một trong hai đầu không dùng Tailscale, và thanh trên cùng đếm số thiết bị đang dùng. Một máy tính không dùng Tailscale cho biết trên hàng của nó rằng, ở mạng khác, nó không thể kết nối tới máy tính nơi thuyền phó của bạn ở. Một máy tính dùng ứng dụng Tailscale riêng được tính là đang dùng. iPhone hoặc iPad cho biết nó có đang dùng Tailscale không, trong Infinitary hay qua ứng dụng Tailscale, và thiết bị chưa dùng sẽ ghi trên hàng của nó là hãy bật trong Infinitary ở đó, tại **Cài đặt → Thiết bị**. Điện thoại dùng Infinitary cũ hơn không bao giờ tự cảnh báo.

Khi Tailscale tích hợp đang bật, máy tính xuất hiện trong tailnet của bạn với tên `infinitary-<computer>`, các liên kết ghép nối mới kèm theo địa chỉ Tailscale của máy, và máy tính điều khiển hoặc máy chạy công việc có bật Tailscale tích hợp sẽ gọi trực tiếp qua thiết bị riêng của nó khi các địa chỉ cục bộ không phản hồi. Quyền truy cập vẫn yêu cầu ghép nối riêng của Infinitary và khóa thiết bị đã ghim; tên người gọi Tailscale chỉ hiển thị để làm ngữ cảnh.

Tailscale chỉ thấy máy tính đang trực tuyến trên tailnet của bạn và chuyển tiếp các gói WireGuard đã mã hóa khi kết nối ngang hàng trực tiếp không thực hiện được; Tailscale không bao giờ thấy tác vụ, tin nhắn, tệp hay khóa của bạn, và tính năng tải nhật ký của Tailscale đã được biên dịch bỏ.

Xem thêm [iPhone và iPad](/vi/iphone-and-ipad/) và [Khắc phục sự cố](/vi/troubleshooting/).
