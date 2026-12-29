---
title: Bí mật
description: Giữ các mật khẩu và khóa mà thủy thủ đoàn của bạn cần, cho phép từng lần dùng trên một thẻ và xem những gì đã dùng chúng.
---

Bí mật giữ các mật khẩu và khóa mà thủy thủ đoàn của bạn cần cho công việc, chẳng hạn khóa dùng để xuất bản trang web của bạn.
Một thủy thủ dùng một bí mật theo tên của nó, và chỉ sau khi bạn cho phép lần dùng đó.
Mỗi giá trị đi thẳng vào Bí mật trên máy tính của bạn: cả thuyền phó lẫn thủy thủ đoàn đều không nhận được nó, và nó luôn được ẩn trừ khi chính bạn sao chép.

<img class="picture-dark" src="/pictures/secrets-dark.webp" alt="Cài đặt, mục Bí mật: ba bí mật được bảo vệ, khóa thư của bản tin cho Production, mật khẩu cơ sở dữ liệu cửa hàng cho Staging và khóa dịch vụ thời tiết cho Personal, chưa cái nào được dùng, hàng mật khẩu cơ sở dữ liệu cửa hàng đang mở với Quyền dùng của thủy thủ đoàn, trong đó Hỏi bạn được chọn bên cạnh Luôn cho phép, và với Sao chép giá trị, Thay thế và Quên, cùng Tìm bí mật, Thêm bí mật, Chuyển từ công cụ khác và Quyền truy cập, lịch sử &amp; khôi phục, và một danh sách Trang đã đăng nhập trống bên dưới." width="1186" height="667" />
<img class="picture-light" src="/pictures/secrets-light.webp" alt="Cài đặt, mục Bí mật: ba bí mật được bảo vệ, khóa thư của bản tin cho Production, mật khẩu cơ sở dữ liệu cửa hàng cho Staging và khóa dịch vụ thời tiết cho Personal, chưa cái nào được dùng, hàng mật khẩu cơ sở dữ liệu cửa hàng đang mở với Quyền dùng của thủy thủ đoàn, trong đó Hỏi bạn được chọn bên cạnh Luôn cho phép, và với Sao chép giá trị, Thay thế và Quên, cùng Tìm bí mật, Thêm bí mật, Chuyển từ công cụ khác và Quyền truy cập, lịch sử &amp; khôi phục, và một danh sách Trang đã đăng nhập trống bên dưới." width="1186" height="667" />

## Nơi giữ các bí mật của bạn {#where-your-secrets-live}

Mở **Cài đặt**, rồi **Bí mật**, hoặc tìm **Mở Bí mật** trong tìm kiếm lệnh.

**Bí mật được bảo vệ** liệt kê từng bí mật theo tên và nơi dùng, cho biết tác vụ nào đã dùng nó gần nhất và vào lúc nào.
**Tìm bí mật** tìm một bí mật theo tên, nơi dùng hoặc tác vụ đã dùng nó gần nhất.

Khi thuyền phó của bạn sống trên một máy Mac, dòng bên dưới danh sách ở đó ghi “Được giữ trên máy tính này. Thủy thủ đoàn của bạn dùng chúng nhưng không bao giờ nhìn thấy, trừ khi bạn sao chép một bí mật.”
Trên máy tính điều khiển thuyền phó, dòng này nêu tên máy Mac đó, chẳng hạn “Lưu trên Mac mini, nơi thuyền phó của bạn ở. Thủy thủ đoàn dùng chúng nhưng không bao giờ thấy nội dung.”
Trên Linux và Windows, dòng này cho biết thủy thủ đoàn của bạn chỉ dùng chúng khi bạn duyệt, nhưng bất kỳ chương trình nào bạn chạy cũng có thể truy cập chúng khi kho bí mật của hệ thống đang mở khóa.

Trên máy Linux không có màn hình hoặc sau khi khởi động với chuỗi khóa bị khóa, Infinitary dùng TPM của máy nếu có thể ngay khi bạn mở chuỗi khóa.
Máy tính dùng TPM mà không có kho bí mật sẽ không giữ bản sao trong chuỗi khóa.
TPM mở Bí mật khi khởi động.
Từ lúc đó, các chương trình chạy bằng tài khoản của bạn có thể đọc chúng.
Hãy mã hóa ổ đĩa để bảo vệ chúng nếu máy tính bị lấy cắp.
systemd 250–255: Các thành viên khác của nhóm tss cũng có thể mở chúng.

Ví dụ: trên Ubuntu 24.04, thẻ sau khi khởi động lại có thể đề xuất lệnh `sudo usermod -aG tss` kèm theo tên tài khoản của bạn.
Lệnh này cấp cho tài khoản của bạn quyền truy cập toàn bộ TPM.
Chọn **Chạy qua SSH** trên máy tính điều khiển thuyền phó hoặc chọn **Sao chép dòng lệnh**, tự chạy lệnh rồi chọn **Tôi đã tự chạy**.
Sau khi lệnh thành công, hãy khởi động lại máy tính Linux và mở khóa chuỗi khóa một lần để TPM có thể mở Bí mật trong những lần khởi động lại sau.
Nếu thẻ hiển thị tên các gói còn thiếu thay cho lệnh, hãy cài các gói đó trước.

Các bí mật ở lại trên máy tính nơi thuyền phó của bạn đang ở.
Trên một máy tính điều khiển thuyền phó của bạn từ nơi khác, **Cài đặt**, rồi **Bí mật** hiển thị cùng các bí mật đó.
Tại đó, bạn có thể thêm, thay thế và quên một bí mật, kết thúc quyền truy cập, xem hoặc hủy một yêu cầu đang chờ, và xuất hoặc xóa **Lịch sử dùng**.
KWallet và KeePassXC vẫn cần bạn mở khóa trên màn hình của chúng.
Nếu kho bí mật của thuyền phó là GNOME Keyring trên Linux, bạn cũng có thể mở khóa hoặc thiết lập nó từ đó ([Khi Bí mật không mở được](#when-secrets-cannot-open)).
Bạn có thể [thiết lập thiết bị duyệt đầu tiên](#when-your-computer-cannot-confirm-you) từ bất kỳ máy tính nào điều khiển thuyền phó, kể cả máy Linux.
Máy Mac hoặc PC Windows dùng để duyệt cũng có **Sao chép giá trị**, **Sao lưu và khôi phục** và **Bắt đầu lại**.
Một cửa sổ Mac hoặc PC Windows đã liên kết và đã được thiết lập để duyệt có thể gỡ bỏ một quyết định đã lưu hoặc dừng việc duyệt của một thiết bị bằng Touch ID, mật khẩu hoặc Windows Hello của máy tính đó.
Những thay đổi về bí mật, quyền truy cập và lịch sử dùng từ một máy tính khác hiển thị trong **Hoạt động**, kèm tên máy tính đó.

## Giữ một bí mật {#keep-a-secret}

1. Chọn **Thêm bí mật**.
2. Đặt cho nó một **Tên**, chẳng hạn “Triển khai trang web”.
3. Dán giá trị vào **Giá trị bí mật**.
4. Nếu bạn giữ hai bí mật cùng tên, hãy phân biệt chúng bằng **Nơi dùng (không bắt buộc)**, chẳng hạn staging hoặc production.
5. Để **Quyền dùng của thủy thủ đoàn** ở **Hỏi bạn**, hoặc chọn **Luôn cho phép** để thủy thủ đoàn dùng nó mà không cần thẻ ([Luôn cho phép](#always-allowed)).
6. Chọn **Lưu bí mật**.

Giá trị luôn được ẩn sau khi lưu.
Chỉ một lần dùng mà bạn cho phép mới nhận được nó, trừ khi chính bạn sao chép.
Mở hàng của một bí mật để [sao chép giá trị](#copy-a-value), **Thay thế** hoặc **Quên** nó.
Quên sẽ xóa bí mật khỏi máy tính nơi thuyền phó của bạn đang ở, nhưng không vô hiệu hóa khóa đó tại nơi đã tạo ra nó.

### Khi một thủy thủ cần một bí mật bạn chưa giữ {#when-a-crewmate-needs-one-you-have-not-kept}

Một thủy thủ cần một bí mật bạn chưa giữ sẽ hỏi nó theo tên, không bao giờ hỏi giá trị.
Khi đó Infinitary tự đưa ra một thẻ, chẳng hạn “Thêm Triển khai trang web vào Bí mật?”, kèm lý do của thủy thủ bằng lời của chính nó.
Khi bạn phải tự tạo hoặc tự tìm bí mật, thẻ còn hiển thị **Cách lấy**: các bước, tên hoặc nơi mà thủy thủ đã nêu cho trường hợp này, cùng một dòng cho biết ai đã viết chúng.
Hãy kiểm tra từng địa chỉ thẻ hiển thị trước khi đăng nhập ở đó.

Nhập hoặc dán từng giá trị vào ô ẩn mà Infinitary vẽ trên thẻ, rồi chọn **Lưu bí mật**.
**Không lưu** sẽ không lưu gì cả.
Thủy thủ nhận được tên của bí mật, không bao giờ nhận được giá trị, và mỗi lần dùng vẫn sẽ hỏi bạn.

Chỉ nhập bí mật vào ô do Infinitary vẽ, không bao giờ nhập vào ô trả lời của một thẻ hay ô tin nhắn của bạn.

## Sao chép một giá trị {#copy-a-value}

Khi chính bạn cần một giá trị, chẳng hạn để dán một khóa vào một trang web, hãy mở hàng của bí mật và chọn **Sao chép giá trị**.
Tại máy tính của thuyền phó, macOS chấp nhận Touch ID hoặc mật khẩu của bạn, Linux hỏi mật khẩu của bạn, còn Windows chấp nhận Windows Hello hoặc mật khẩu Windows của bạn.
Trên máy đã liên kết và thiết lập để duyệt, hãy dùng Touch ID trên Mac hoặc Windows Hello trên PC. Chỉ mật khẩu thì không duyệt được lần sao chép đó.

Giá trị chỉ được đưa vào bộ nhớ tạm của máy tính nơi bạn đã xác nhận việc sao chép.
Trên Mac và trên Windows, giá trị không được chuyển sang các thiết bị khác của bạn.
Trên Linux, một công cụ lưu lịch sử bộ nhớ tạm vẫn có thể giữ nó, và hàng của bí mật sẽ cho biết điều đó.

Sau đó hàng ghi “Đã sao chép. Giá trị sẽ rời khỏi bộ nhớ tạm lúc” kèm một thời điểm, 90 giây sau khi sao chép.
Infinitary xóa giá trị vào lúc đó, hoặc khi bạn chọn **Xóa ngay**, hoặc khi bạn thoát Infinitary.
Nếu từ đó bạn đã sao chép thứ khác, Infinitary để yên bộ nhớ tạm của bạn.

Tại máy tính của thuyền phó, hàng của bí mật và [Lịch sử dùng](#use-history-and-backups) ghi **Bạn đã sao chép**. Với máy Mac hoặc PC Windows đã liên kết, lịch sử ghi thời điểm và tên máy đã cho phép, chứ không cho biết giá trị đã đến bộ nhớ tạm hay chưa.
Nơi máy tính của bạn không thể xác nhận đó là bạn, nút này bị tắt và hàng cho biết lý do.

Thuyền phó của bạn không bao giờ sao chép một giá trị.
Nếu bạn nhờ nó lấy một giá trị, nó sẽ mang đến cho bạn một thẻ, chẳng hạn “Mở Triển khai trang web trong Bí mật”, có nút **Mở Bí mật** mở hàng của bí mật đó cho bạn.

## Cho phép một lần dùng {#allow-a-use}

Khi một thủy thủ muốn dùng một bí mật, Infinitary đưa ra một thẻ, chẳng hạn “Cấp khóa App Store Connect cho python3?”, với tác vụ đã yêu cầu ở phía trên tiêu đề.
Thẻ cho biết chính xác cái gì sẽ nhận được bí mật:

- **Bí mật**: từng bí mật, và tên mà chương trình nhận nó.
- **Chạy**: lệnh chính xác.
- **Chạy trong**: container riêng của tác vụ, khi các lệnh của tác vụ [chạy trong container](/vi/projects/#working-copies).
  Chương trình khởi động ở đó, và trong lúc nó chạy, bí mật không được che khỏi các chương trình khác trong container ấy.
- **Lý do của thủy thủ**: lý do của thủy thủ, bằng lời của chính nó.

**Mọi thứ đã được kiểm tra** liệt kê những gì Infinitary đã kiểm tra về chương trình, và những gì nó không thể kiểm tra.
Sau đó hãy chọn:

- **Chỉ lần này** chỉ cấp bí mật cho lần chạy này.
- **Cho phép trong tác vụ này** cấp bí mật cho lần chạy này, và cho phép mọi chương trình trong tác vụ đó dùng lại cùng các bí mật cho đến khi tác vụ đóng, với bất kỳ đối số hay tập lệnh nào.
  Quyền này vẫn giữ nguyên khi Infinitary khởi động lại, và kéo dài cho đến khi tác vụ đóng, bạn thay thế bí mật, hoặc bạn nhấn **Kết thúc quyền truy cập** trên hàng của bí mật trong Cài đặt → Bí mật.
  Lựa chọn này chỉ có cho tác vụ của một thủy thủ, và không bao giờ có với một bí mật được đặt để hỏi mỗi lần.
  Bạn cũng có thể chọn nó trên một điện thoại, máy Mac hoặc PC Windows duyệt việc dùng bí mật, để một loạt lần chạy trong một tác vụ chỉ hỏi bạn một lần.
  Khi chương trình chạy trên một máy tính khác đang chạy công việc, quyền này chỉ áp dụng cho các lần chạy của tác vụ đó trên máy tính đó, và dòng bên cạnh nút ghi tên máy tính.
- **Luôn cho phép** cấp bí mật cho lần chạy này và đặt mọi bí mật trên thẻ thành [Luôn cho phép](#always-allowed): mọi chương trình, mọi tác vụ, mọi máy tính của bạn, cho đến khi bạn tắt trong Cài đặt.
  Nút này chỉ có trong Infinitary trên máy tính nơi thuyền phó của bạn ở.
- **Để sau** từ chối, và lần chạy tiếp theo sẽ hỏi lại.

Một dòng phía trên các nút cho biết mỗi nút có phạm vi đến đâu.

Mỗi lần cho phép đều yêu cầu bạn xác nhận trước: trên Mac bằng Touch ID hoặc mật khẩu của bạn, trên Linux bằng mật khẩu của bạn, và trên Windows bằng Windows Hello hoặc mật khẩu Windows của bạn.
Ở nơi đã thiết lập Windows Hello, Windows hỏi khuôn mặt, vân tay hoặc mã PIN của bạn thay cho mật khẩu.
Thứ nhận được một bí mật có thể giữ lại nó.
Khi lý do của thủy thủ nêu một bài thử, như thử một cuộc gọi thoại, việc cho phép cũng trao cho tác vụ đó sự đồng ý của bạn với bài thử cho đến khi tác vụ kết thúc, nên thủy thủ chỉ hỏi bạn trên thẻ này.
Việc cho phép không bao giờ duyệt điều gì khác, như triển khai hay gửi đi một thứ gì đó.
Thủy thủ được báo khi chương trình của nó bắt đầu, để nó tiếp tục công việc, và được báo lần chạy có hoàn tất hay không, không bao giờ được biết chương trình đã in ra gì.
Một yêu cầu chờ bạn chừng nào tác vụ của nó còn mở, nên bạn có thể trả lời sau nhiều giờ.
Nếu trong lúc đó có bất cứ thứ gì nó sẽ dùng đã thay đổi, chẳng hạn chương trình hay bí mật, Infinitary không chạy gì cả và thủy thủ sẽ hỏi lại.
Một thủy thủ hỏi lại cùng một chương trình với cùng các bí mật sẽ cập nhật lần chạy đang chờ của nó thay vì thêm lần chạy mới.
Nếu Infinitary đóng trong khi một yêu cầu đang chờ hoặc chương trình của nó đang chạy, thủy thủ sẽ được báo kết quả khi Infinitary mở lại.

Trong khi một yêu cầu đang chờ, Cài đặt → Bí mật hiển thị nó ở trên cùng, với **Xem yêu cầu** để mở thẻ của nó.

### Khi nhiều lần chạy cùng chờ {#when-several-runs-wait}

Khi các thủy thủ cùng lúc xin nhiều lần chạy, từ một tác vụ hay từ nhiều tác vụ, một thẻ duy nhất liệt kê mỗi lần chạy thành một hàng, kèm tác vụ đã xin.
Mọi hàng đều được đánh dấu sẵn, và con số phía trên các nút cho biết bạn đang cho phép bao nhiêu lần chạy; bỏ dấu lần chạy bạn không muốn.
Một lần xác nhận cho phép mọi lần chạy được đánh dấu, mỗi lần đúng như hàng của nó hiển thị, còn lần chạy bị bỏ dấu sẽ bị từ chối, và thủy thủ của nó được báo.
**Cho phép trong từng tác vụ** và **Luôn cho phép** chỉ xuất hiện khi mọi lần chạy trên thẻ đều có thể nhận chúng.
**Luôn cho phép** đặt mọi bí mật mà các lần chạy được đánh dấu nêu tên thành Luôn cho phép.
Một lần chạy xin trong lúc thẻ đang hiện sẽ được thêm vào thẻ, và bấm vào thẻ như nó trước đó sẽ không làm gì cả, nên hãy đọc lại rồi chọn.
Một yêu cầu Infinitary tự đưa ra cho chính nó, không phải cho một thủy thủ, vẫn có thẻ riêng.
Một điện thoại, máy Mac hoặc PC Windows duyệt thay cho máy tính nơi thuyền phó của bạn sống cho phép mọi lần chạy được đánh dấu chỉ với một lần bấm và một lần xác nhận ở đó, chẳng hạn Face ID, Touch ID hoặc Windows Hello, cho lần này hoặc cho từng tác vụ.
Thiết bị có Infinitary cũ hơn cho phép một lần chạy được đánh dấu mỗi lần bấm.

### Khi một kết nối cần bí mật {#when-a-connection-needs-one}

Một máy chủ MCP chạy chương trình có thể cần một khóa bạn đã giữ trong Bí mật.
Hãy nhờ thuyền phó cấp khóa đó: Infinitary hiện một thẻ nêu bí mật, kết nối, chương trình của nó và biến mà khóa được đưa vào.
**Cho phép** yêu cầu bạn xác nhận một lần, rồi kết nối nhận khóa mỗi lần khởi chạy, không hỏi thêm.
Những gì bạn đã đặt Luôn cho phép ở đó vẫn giữ nguyên, và bạn có thể thêm máy chủ mới bằng cùng một lần nhấn.
Nếu chương trình không khởi chạy được với khóa đó, không có gì thay đổi.
Kết nối giữ bản sao riêng: **Thay thế** cũng cập nhật bản sao ở đó, còn **Quên** để nó lại đó cho đến khi bạn gỡ kết nối.

### Khi một dịch vụ khác cần bí mật {#when-another-service-needs-one}

Thuyền phó cũng có thể cấp một bí mật đã giữ cho mọi mục khác trong Cài đặt cần khóa, nên bạn không bao giờ phải dán khóa vào đó:

- một dịch vụ **Tìm kiếm trên web**, Gemini trong **Giọng nói trực tiếp**, một mô hình quyết định và **Báo cáo sử dụng**
- bot Discord, ứng dụng khách Google của riêng bạn và ứng dụng của riêng bạn cho một máy chủ MCP
- một máy chủ mã nguồn, như GitLab, và một API tùy chỉnh

Thẻ nêu bí mật, nơi nhận và từng địa chỉ mà khóa được gửi đến.
**Cho phép** yêu cầu bạn xác nhận một lần; sau đó Infinitary thử khóa ở đó và chỉ giữ bản sao nếu nó hoạt động.
Bản sao được dùng mà không hỏi thêm cho đến khi bạn gỡ nó trong Cài đặt.
Google và máy chủ MCP vẫn yêu cầu bạn đăng nhập trong trình duyệt sau đó.
**Thay thế** cũng cập nhật bản sao ở đó, còn **Quên** để nó lại đó và cho biết ở đâu.
Bạn vẫn có thể tự nhập khóa trong Cài đặt.

## Quyết định đã lưu {#saved-decisions}

Mở **Quyền truy cập, lịch sử & khôi phục** bên dưới danh sách bí mật, rồi **Quyết định đã lưu**.
Mỗi quyết định bạn đã lưu bằng **Luôn cho phép** trong một phiên bản Infinitary cũ hơn được liệt kê thành một câu, và vẫn chỉ áp dụng cho đúng lần chạy đó.
**Luôn cho phép** không còn lưu quyết định mới: nó đặt các bí mật thành [Luôn cho phép](#always-allowed).
Tại đây bạn có thể **Gỡ bỏ** một quyết định: máy tính của bạn yêu cầu bạn xác nhận, và thủy thủ đoàn sẽ hỏi lại bạn trước lần dùng tiếp theo.

## Luôn cho phép {#always-allowed}

Mỗi bí mật ở **Hỏi bạn**, như lúc đầu, hoặc **Luôn cho phép**.
Một bí mật ở **Luôn cho phép** được mọi chương trình thủy thủ đoàn của bạn chạy dùng mà không cần thẻ, trong mọi tác vụ, trên mọi máy tính của bạn.
Nó hợp với một khóa mà nhà cung cấp giới hạn số tiền có thể tiêu, chẳng hạn khóa API có hạn mức sử dụng, khi việc duyệt từng lần dùng chỉ làm bạn chậm lại.
Bên nhận nó có thể giữ lại hoặc gửi đi, nên chỉ chọn điều này cho khóa có hạn mức chi tiêu ở nhà cung cấp.

Mở dòng của bí mật trong Cài đặt → **Bí mật** và bấm **Luôn cho phép** bên cạnh **Quyền dùng của thủy thủ đoàn**: dòng đó nói rõ rủi ro, và khi bạn chọn **Luôn cho phép** lần nữa, máy tính của bạn yêu cầu bạn xác nhận.
Dòng đó sau đó hiện “Luôn cho phép” trước lần dùng gần nhất và giữ cảnh báo ấy dưới lựa chọn.
Bấm **Hỏi bạn** để chuyển lại: dòng đó hỏi “Hỏi trước khi dùng?”, rồi máy tính của bạn yêu cầu bạn xác nhận.
Trên máy Mac hoặc PC Windows đã liên kết và thiết lập để duyệt việc dùng bí mật, bạn cũng có thể bật hoặc tắt tùy chọn này, gỡ bỏ quyết định đã lưu hoặc ngừng duyệt.

Một lần dùng có nhiều bí mật chỉ chạy mà không cần thẻ khi mọi bí mật đều ở Luôn cho phép.
Luôn cho phép là sự đồng ý của bạn để thủy thủ đoàn dùng bí mật và tiêu tiền qua nó; mọi việc khác lần chạy làm, như gửi, triển khai hay xuất bản, vẫn hỏi bạn.
**Lịch sử dùng** đánh dấu mỗi lần dùng như vậy là “Được cho phép theo cài đặt của bạn”.
**Sao chép giá trị** vẫn yêu cầu xác nhận mỗi lần.
Thay thế bí mật giữ nguyên cài đặt, còn quên bí mật thì bỏ cài đặt.
Tổ chức của bạn có thể tắt Luôn cho phép; khi đó mọi bí mật lại hỏi, và cài đặt quay lại khi chính sách được gỡ ([Quản lý Infinitary trong tổ chức của bạn](/vi/manage-in-your-organization/)).

## Duyệt từ điện thoại của bạn {#approve-from-your-phone}

Bạn có thể cho phép một lần dùng từ iPhone hoặc iPad khi bạn không ở cạnh máy tính.

1. Trong Cài đặt → **Thiết bị**, bật **Duyệt việc dùng bí mật** trên hàng của điện thoại.
2. Mở Infinitary trên điện thoại, điện thoại sẽ hiển thị mã của nó.
3. Chọn **So sánh mã**, và kiểm tra rằng mã trên thẻ ở máy tính của bạn khớp với mã trong Cài đặt của điện thoại → **Điện thoại này** → **Quyền duyệt Bí mật**.
4. Chọn **Xác nhận và cho phép** trên máy tính của bạn, máy tính sẽ yêu cầu bạn xác nhận.

Từ đó trở đi, thẻ của một yêu cầu trên điện thoại sẽ có **Chỉ lần này** và **Để sau**, và **Cho phép trong tác vụ này** khi thẻ có lựa chọn đó.
Mỗi lần Cho phép đều yêu cầu Face ID, Touch ID hoặc mật mã của điện thoại.
Bạn có thể luôn cho phép hoặc cho phép trong 10 phút và xác nhận trên máy Mac hoặc PC Windows dùng để duyệt, ngay cả khi máy tính của thuyền phó không có màn hình.
Một máy Mac điều khiển thuyền phó của bạn từ nơi khác cũng có thể duyệt các lần dùng, được thiết lập theo cùng cách từ hàng của nó.
Một PC Windows cũng vậy, với Windows Hello cho mỗi lần Cho phép.
Nếu Windows Hello chưa được thiết lập trên PC đó, hàng của nó sẽ bảo bạn thiết lập ở đó trước; mật khẩu Windows của bạn không bao giờ duyệt thay cho nó.

Để dừng, hãy tắt công tắc, hoặc chọn **Dừng duyệt** bên dưới **Thiết bị duyệt** trong **Quyền truy cập, lịch sử & khôi phục**.

## Chuyển bí mật từ công cụ khác {#move-secrets-from-another-tool}

Nếu bạn giữ bí mật trong một công cụ khác, chẳng hạn Automic Vault, một tệp .env hoặc Chuỗi khóa trên máy Mac của bạn, một thủy thủ có thể đưa chúng vào Bí mật mà không nhìn thấy giá trị nào.

1. Chọn **Chuyển từ công cụ khác** trong Cài đặt → Bí mật, hoặc **Chuyển bí mật từ công cụ khác** trong tìm kiếm lệnh.
2. Ô tin nhắn của bạn bắt đầu yêu cầu gửi thuyền phó; hãy nêu tên công cụ và gửi đi.
3. Thủy thủ đưa ra một thẻ, chẳng hạn “Đưa 3 bí mật từ Automic Vault vào?”, nêu lệnh nó chạy hoặc tệp nó đọc, và lý do.
4. Đánh dấu từng bí mật muốn giữ, rồi chọn **Đưa vào Bí mật**, hoặc **Không đưa vào**.

Infinitary tự chạy lệnh hoặc tự đọc tệp, và chỉ giữ những gì bạn đánh dấu.
Với một tệp như tệp .env, **Đọc tệp** trước hết liệt kê các tên mà tệp chứa.
Thủy thủ nhận được các tên, không bao giờ nhận được giá trị, và bản trong công cụ kia vẫn giữ nguyên.
Bạn có thể chọn chúng trong cửa sổ Infinitary trên máy tính nơi thuyền phó của bạn đang ở, hoặc trên thẻ ở iPhone hay iPad của bạn.
Khi lệnh cần một khóa mà Bí mật đang giữ, chẳng hạn khóa mở kho của bạn, **Đưa vào Bí mật** sẽ yêu cầu bạn xác nhận tại nơi bạn chọn nó, như một lần Cho phép: điện thoại, máy Mac hoặc PC Windows cần bật **Duyệt việc dùng bí mật** trước.

Khi công cụ nằm trên một máy tính khác của bạn có chạy công việc, hãy nêu tên máy tính đó trong yêu cầu, và một thủy thủ làm việc ở đó sẽ lấy bí mật từ máy đó.
Thẻ vẫn xuất hiện trên máy tính nơi thuyền phó của bạn đang ở, với một dòng **Trên máy tính** nêu tên máy tính chạy lệnh.
Khi bạn chọn **Đưa vào Bí mật**, máy tính đó chạy lệnh và chỉ gửi những bí mật bạn đã đánh dấu, một lần, qua kết nối giữa các máy tính của bạn.
**Đọc tệp** gửi mọi giá trị trong tệp một lần, để thẻ có thể liệt kê tên của chúng, và Bí mật vẫn chỉ giữ những gì bạn đánh dấu.
Khi lệnh đó cần một khóa mà Bí mật đang giữ, bạn xác nhận theo cùng cách đó, và Infinitary gửi khóa đến máy tính đó chỉ cho đúng một lần chạy ấy.

## Chuyển khóa từ một trang web {#move-a-key-from-a-website}

Khi bạn tạo khóa mới trên một trang web trong trình duyệt của tác vụ, thủy thủ thấy rằng trang đang hiện một khóa, không bao giờ thấy chính khóa đó.
Thủy thủ có thể đưa ra một thẻ chuyển khóa vào Bí mật, nên bạn không phải sao chép gì.

1. Đọc thẻ: thẻ nêu trang web, trang, những chữ bên cạnh khóa, tên để giữ và lý do.
2. Chọn **Đưa vào Bí mật**, hoặc **Không đưa vào**.

Khi bạn chọn, Infinitary đọc lại khóa từ trang và không giữ gì nếu trang đã thay đổi.
Thủy thủ nhận được tên của khóa, không bao giờ nhận được khóa.
Chữ được gõ vào trang, chẳng hạn số thẻ, mã hoặc mật khẩu, không bao giờ được chuyển theo cách này.
Khi trang web chỉ đưa khóa qua nút Sao chép riêng của nó hoặc trong một ô nhập chữ, thủy thủ sẽ nhờ bạn trên một thẻ dán khóa vào Bí mật.

## Khóa cho các tích hợp của bạn {#keys-for-your-integrations}

Khi bạn đăng nhập vào Google, GitHub, GitLab, Bitbucket hoặc vào một máy chủ MCP, hoặc thêm một máy chủ MCP kèm khóa, trong Cài đặt → **Tích hợp**, Infinitary giữ các khóa đó trong Bí mật.
Nó cũng giữ bí mật của ứng dụng khách Google mà bạn thiết lập ở đó.
Bí mật liệt kê chúng với **Quản lý trong Tích hợp** thay cho Thay thế và Quên.
Khóa của một máy chủ còn có **Sao chép giá trị**; mục của một lần đăng nhập thì không.
Infinitary dùng chúng mà không hỏi, vì việc đăng nhập, hoặc việc thêm máy chủ kèm khóa của nó, chính là sự đồng ý của bạn.
Thủy thủ đoàn của bạn không thể nhìn thấy hay xin dùng chúng.
Hãy đăng xuất, hoặc gỡ bỏ máy chủ, trong Tích hợp để quên chúng.
Xem [Tích hợp](/vi/integrations/).

## Lịch sử dùng và bản sao lưu {#use-history-and-backups}

**Lịch sử dùng** liệt kê từng lần dùng: những bí mật nào, lý do, chương trình, cách nó được cho phép và kết thúc ra sao, không bao giờ có giá trị.
Khi một lần chạy của thủy thủ thất bại vì một lý do Infinitary nhận ra được, chẳng hạn một tệp cần có mà bản sao đã bỏ ra ngoài, dòng đó cũng ghi lý do ấy, không bao giờ ghi đầu ra của lần chạy.
Những lần ứng dụng tự dùng một khóa hoặc lần đăng nhập bạn đã đưa cho nó, như **Tìm kiếm trên web** hay mô hình quyết định, hiện mười lần mới nhất từng lần một và đếm các lần cũ hơn trên một dòng mỗi ngày, kèm cách chúng kết thúc.
Lịch sử được giữ cho đến khi bạn xóa, với **Xuất lịch sử** và **Xóa lịch sử**.

**Sao lưu và khôi phục** có **Lưu bản sao lưu đã mã hóa**, lưu một bản sao đã mã hóa và một khóa khôi phục riêng.
Hãy giữ chúng tách biệt: bất kỳ ai có cả hai đều đọc được các giá trị đã lưu, và khóa này không thể đặt lại.
Trên máy Mac hoặc PC Windows dùng để duyệt, hãy chọn cả hai tệp và xác nhận trên máy đó. Bản sao lưu ở nơi bạn chọn.
**Khôi phục từ bản sao lưu** thay thế các giá trị đã lưu và xóa các quyết định đã lưu, Luôn cho phép, việc duyệt bằng thiết bị và quyền truy cập tạm thời.

## Khi máy tính của bạn không thể xác nhận đó là bạn {#when-your-computer-cannot-confirm-you}

Một số máy tính không có cách nào xác nhận đó là bạn, chẳng hạn máy tính Linux chạy bản AppImage, hoặc máy tính Windows không có Windows Hello mà tài khoản không có mật khẩu.
Trên máy đó, Bí mật vẫn giữ các lần đăng nhập trong **Tích hợp**, nhưng không lần dùng mới nào của thủy thủ đoàn có thể được cho phép.
Một thông báo ở đầu mục Bí mật cho biết điều này, và cách thay đổi, chẳng hạn cài gói .deb, .rpm hoặc gói Arch.
Trên máy tính Linux cài gói .deb, .rpm hoặc gói Arch mà không có màn hình nền trên chính màn hình của nó, hoặc bạn truy cập qua màn hình từ xa hay SSH, thông báo sẽ hướng dẫn thiết lập một thiết bị duyệt việc dùng bí mật thay vào đó, như mô tả bên dưới.
Trên máy tính Windows như vậy, thông báo hướng dẫn đặt mật khẩu trong Cài đặt Windows, mục Tài khoản → Tùy chọn đăng nhập; tại đó bạn cũng có thể thiết lập Windows Hello.
Sau mỗi lần khởi động Infinitary, thông báo xuất hiện khi bạn bấm OK trong Bảo mật Windows mà không nhập mật khẩu.
**Thêm bí mật** và **Chuyển từ công cụ khác** bị tắt, cũng như **Duyệt việc dùng bí mật** trong Cài đặt → **Thiết bị** trên máy tính đó, **Gỡ bỏ** trong **Quyết định đã lưu** và **Dừng duyệt**.
Một lần dùng được một quyết định đã lưu bao gồm, hoặc có mọi bí mật đều ở Luôn cho phép, vẫn chạy.
Nếu một điện thoại, máy Mac hoặc PC Windows đã duyệt việc dùng bí mật, mục này và từng lần dùng đang chờ đều nêu tên thiết bị đó: hãy cho phép từng lần dùng từ đó, một lần hoặc cho tác vụ của nó, và **Thêm bí mật** cùng **Chuyển từ công cụ khác** vẫn bật.
Trên máy Mac hoặc PC Windows đã thiết lập để duyệt, bạn cũng có thể chọn **Luôn cho phép** hoặc **Cho phép trong 10 phút** khi thẻ có các lựa chọn đó, hoặc bật hay tắt **Luôn cho phép** cho từng khóa.
Nếu một cửa sổ Mac hoặc PC Windows đã liên kết đã được thiết lập để duyệt, **Gỡ bỏ** và **Dừng duyệt** lại dùng được trong phần cài đặt **Bí mật** của thuyền phó.
Sau khi trả lời câu hỏi ở đó, hãy mở **Bí mật** trên máy tính được nêu tên và xác nhận bằng Touch ID, mật khẩu hoặc Windows Hello của chính máy đó.

Với thiết bị đầu tiên, hãy dùng máy tính điều khiển thuyền phó và có thể xác nhận danh tính của bạn. Để thêm thiết bị khác, hãy dùng máy Mac hoặc máy tính Windows điều khiển thuyền phó đã được thiết lập để duyệt. Nếu chưa có máy nào như vậy và máy tính của thuyền phó không thể xác nhận danh tính của bạn, bạn có thể xác nhận trên bất kỳ máy Mac hoặc máy tính Windows nào điều khiển thuyền phó.

1. Trong Cài đặt → **Thiết bị** trên máy tính đó, bật **Duyệt việc dùng bí mật** trên hàng của điện thoại, máy Mac hoặc PC Windows sẽ duyệt.
2. Khi thẻ xuất hiện, kiểm tra rằng mã trên thẻ khớp với mã mà thiết bị đó hiển thị.
3. Chọn **Xác nhận và cho phép** trên thẻ ở máy tính bạn đang dùng, máy tính sẽ yêu cầu Touch ID, Windows Hello hoặc mật khẩu của chính nó.

Sau đó **Hoạt động** ghi tên máy tính đã xác nhận.

## Khi Bí mật không thể mở {#when-secrets-cannot-open}

Nếu Bí mật vẫn bị khóa khi thuyền phó khởi động trên Linux, một thẻ sẽ xuất hiện trong mỗi cửa sổ.
Cho đến khi bạn mở khóa, thủy thủ đoàn không thể dùng các bí mật đã lưu, các tài khoản đã đăng nhập trong Tích hợp hay khóa Google và MCP.
Với GNOME Keyring, hãy nhập mật khẩu chuỗi khóa trên thẻ, kể cả từ máy tính khác.
Với KWallet hoặc KeePassXC, hãy mở khóa kho ngay trên máy tính Linux.
Thẻ biến mất khỏi mọi cửa sổ ngay khi Bí mật mở được.

Nếu TPM bị thay hoặc xóa, hãy chọn **Khôi phục Bí mật** trên thẻ hoặc trong Cài đặt → Bí mật rồi nhập mật khẩu GNOME Keyring.
Infinitary khóa chuỗi khóa để kiểm tra mật khẩu của bạn.
Nếu mật khẩu sai, chuỗi khóa vẫn bị khóa.
Khi khôi phục, các giá trị được giữ lại nhưng quyền đã lưu, “Luôn cho phép” và các thiết bị phê duyệt được đặt lại.
Nếu bạn quên mật khẩu, dùng KWallet hoặc KeePassXC hay không có bản sao dùng được, hãy khôi phục từ bản sao lưu hoặc chọn **Bắt đầu lại** trong Cài đặt → Bí mật. Máy tính phải xác nhận danh tính của bạn. Bắt đầu lại sẽ xóa các giá trị. Nếu máy tính dùng chuỗi khóa, Infinitary sẽ lưu bản sao khôi phục mới ở đó. Nếu chuỗi khóa đang bị khóa, Infinitary sẽ lưu bản sao vào lần đọc bí mật tiếp theo sau khi mở khóa.

Nếu TPM vẫn mở được Bí mật nhưng chuỗi khóa chặn việc thay thế, hãy chọn **Mở khóa** rồi thử lại. Nếu TPM gặp lỗi trên máy tính chạy công việc, hãy đăng nhập lại vào dịch vụ lưu trữ mã trên máy đó.

Nếu kho bí mật của máy tính đang bị khóa, Bí mật hiển thị **Kho lưu trữ đang khóa**, với **Mở khóa hoặc kiểm tra lại**.
Các yêu cầu tiếp tục chờ cho đến khi kho mở.

Nếu Bí mật không xác nhận được một lần lưu có được giữ lại hay không, nó sẽ dừng cho đến khi bạn khởi động lại Infinitary: Cài đặt nhắc bạn khởi động lại và không hiển thị **Mở khóa hoặc kiểm tra lại**, vì mở khóa không đưa nó trở lại.
Sau khi khởi động lại, Bí mật chỉ giữ lần lưu đó nếu kho bí mật của bạn đã nhận nó.

Trên Linux, một kho bí mật chưa có chuỗi khóa sẽ hiển thị **Không có chuỗi khóa**, với **Thiết lập chuỗi khóa**: hệ thống của bạn hỏi mật khẩu cho chuỗi khóa mới, ngay trên máy tính Linux đó; hãy chọn mật khẩu đăng nhập của bạn để chuỗi khóa tự mở mỗi khi bạn đăng nhập.
Khi cả kho bí mật và TPM đều không dùng được, Bí mật hiển thị **Không có kho bí mật**: hãy cài đặt GNOME Keyring, hoặc bật kho bí mật trong KWallet hoặc KeePassXC, rồi nhấn **Kiểm tra lại**.
Một thẻ yêu cầu bạn thêm bí mật sẽ hiển thị cùng bước này thay cho **Lưu bí mật**.

Nếu thuyền phó của bạn ở trên một máy tính Linux không có màn hình, lời nhắc của chính kho bí mật không có chỗ nào để hiện.
Nếu kho đó là GNOME Keyring, hãy mở **Cài đặt**, rồi **Bí mật** trên máy tính bạn dùng để điều khiển thuyền phó: **Thiết lập chuỗi khóa** hỏi mật khẩu chuỗi khóa mới hai lần, và **Mở khóa** hỏi mật khẩu chuỗi khóa.
Mật khẩu được gửi đến máy tính không có màn hình một lần và không được lưu ở đâu cả.
Với một kho bí mật khác, Bí mật cho biết chỉ màn hình của chính máy tính đó mới mở được nó.

Nếu Infinitary không còn đọc được những gì nó đã giữ, Bí mật hiển thị **Cần khôi phục** và không cho phép lần dùng nào.
**Tùy chọn khôi phục** mở **Sao lưu và khôi phục**, để khôi phục từ một bản sao lưu.
**Bắt đầu lại** xóa các bí mật bạn đã lưu, các quyết định đã lưu, việc duyệt bằng thiết bị và quyền truy cập tạm thời, và không thể hoàn tác.
Bạn có thể xác nhận **Khôi phục từ bản sao lưu** hoặc **Bắt đầu lại** trên máy Mac hoặc PC Windows dùng để duyệt nếu thuyền phó còn xác minh được quyền duyệt. Nếu không có bản ghi đó, bạn phải xác nhận trên máy tính của thuyền phó.

## Trang đã đăng nhập {#signed-in-sites}

Cuối mục Bí mật liệt kê **Trang đã đăng nhập**: các trang bạn đã đăng nhập trong trình duyệt của một tác vụ.
Chúng nằm trong hồ sơ trình duyệt của máy tính đó, không nằm trong kho lưu trữ được bảo vệ.
Trên một máy tính không giữ bí mật được bảo vệ nào, Bí mật chỉ có danh sách này.
Xem [Trình duyệt của thủy thủ đoàn](/vi/the-crews-browser/#signed-in-sites).

## Khi thuyền phó của bạn chuyển đi {#when-your-first-mate-moves}

Trước khi chuyển, hãy kiểm tra xem Bí mật có đi cùng không. Khi nhấn **Chuyển ngay**, hãy xác nhận một lần trên máy tính bạn đang dùng.
Đó có thể là máy tính cũ hoặc máy Mac hay PC Windows đã thiết lập để duyệt việc dùng bí mật. Dùng Touch ID hoặc mật khẩu trên máy Mac, Windows Hello trên Windows hoặc mật khẩu trên máy tính Linux cũ.
Bạn vẫn có thể chuyển thuyền phó từ một cửa sổ khác không có quyền duyệt. Bí mật sẽ ở lại, trừ khi máy tính mới đã giữ chúng cùng bản sao.
Khi bạn xác nhận, các bí mật được chuyển đi ở dạng niêm phong để chỉ máy tính mới mở được.
Nếu chuỗi khóa của máy tính đó đang khóa khi thuyền phó của bạn khởi động ở đó, một thẻ ở đó sẽ yêu cầu bạn mở khóa và nhấn **Thử lại**.
Các thiết bị duyệt của bạn cũng đi cùng, và máy Mac mà thuyền phó rời đi sẽ trở thành một trong số đó.
Các lựa chọn đã lưu bắt đầu trống trên máy tính mới, và mọi bí mật lại hỏi cho đến khi bạn đặt nó thành Luôn cho phép ở đó.
Nếu bạn không xác nhận, thuyền phó của bạn ở lại chỗ cũ.
Một máy tính cũ hơn, hoặc một máy không thể giữ chúng, sẽ không nhận được gì: khi đó các bí mật của bạn ở lại trên máy tính mà thuyền phó rời đi, và bạn thêm lại chúng trên máy mới.

Một máy tính [giữ một bản sao thuyền phó của bạn](/vi/your-other-computers/#keep-a-copy-on-another-computer) cũng có thể giữ các bí mật của bạn.
Chọn **Giữ Bí mật ở đó** trong danh sách **Sẵn sàng tiếp quản** của máy đó trong Cài đặt → **Thiết bị**, rồi xác nhận ngay trên máy tính đó.
Nếu sau này thuyền phó của bạn chuyển sang đó, hoặc [khởi động từ bản sao đó](/vi/your-other-computers/#take-over), nó sẽ mang theo các giá trị.
Nếu máy tính đó đã giữ các bí mật riêng, một thẻ ở đó sẽ hỏi nên dùng bộ nào.
Nó không mang theo quyết định đã lưu hay thiết bị duyệt nào, nên mỗi lần dùng sẽ hỏi lại bạn và mỗi điện thoại phải được thiết lập lại.

Xem thêm [Các máy tính khác của bạn](/vi/your-other-computers/#move-your-first-mate) và [Những gì rời khỏi máy tính của bạn](/vi/what-leaves-your-computer/#secrets).
