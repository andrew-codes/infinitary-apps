---
title: Tích hợp
description: Kết nối GitHub, GitLab, Bitbucket, Google và các máy chủ MCP để thuyền phó và thủy thủ đoàn của bạn có thể truy cập chúng, và chọn những gì mỗi tích hợp được làm mà không cần hỏi bạn.
---

Tích hợp là một kết nối đến thứ gì đó bên ngoài các dự án của bạn, chẳng hạn GitHub, Gmail hay một dịch vụ của riêng bạn.
Mỗi tích hợp được đăng nhập dưới tên bạn.
Thuyền phó, thủy thủ đoàn, các tự động hóa và các bảng của bạn truy cập nó theo cùng một cách, qua cùng một đăng nhập và cùng các quy tắc.

<img class="picture-dark" src="/pictures/integrations-dark.webp" alt="Cài đặt, mục Tích hợp: Nơi lưu trữ dự án, với nhóm của máy tính nơi thuyền phó của bạn sống gồm một đăng nhập GitHub, hàng Commit với tên của nó và các nút để thêm GitHub Enterprise, GitLab hoặc Bitbucket, tiếp theo là nhóm của một máy tính khác với đăng nhập GitHub riêng, rồi Kết nối với một máy chủ Notes chạy trên máy tính đó và các nút để thêm Google, máy chủ MCP, Notion, Linear, Atlassian hoặc Slack." width="1100" height="665" />
<img class="picture-light" src="/pictures/integrations-light.webp" alt="Cài đặt, mục Tích hợp: Nơi lưu trữ dự án, với nhóm của máy tính nơi thuyền phó của bạn sống gồm một đăng nhập GitHub, hàng Commit với tên của nó và các nút để thêm GitHub Enterprise, GitLab hoặc Bitbucket, tiếp theo là nhóm của một máy tính khác với đăng nhập GitHub riêng, rồi Kết nối với một máy chủ Notes chạy trên máy tính đó và các nút để thêm Google, máy chủ MCP, Notion, Linear, Atlassian hoặc Slack." width="1100" height="665" />

## Các tích hợp nằm ở đâu {#where-integrations-live}

Mở **Cài đặt**, rồi **Tích hợp**.
Bạn cũng có thể tìm **Mở Tích hợp** trong tìm kiếm lệnh.

Thẻ mục này có hai danh sách.
**Nơi lưu trữ dự án** có một nhóm cho mỗi máy tính của bạn, máy tính của thuyền phó đứng đầu.
Mỗi nhóm hiển thị các đăng nhập của máy tính đó vào GitHub, GitLab, GitHub Enterprise hoặc Bitbucket, và dưới mỗi đăng nhập là **Commit với tên**: tên và email mà các commit mới của tác vụ mang ở đó.
**Kết nối** chứa mọi thứ khác mà thuyền phó và thủy thủ đoàn của bạn truy cập, từ mọi máy tính.
Một bảng bạn đã yêu cầu mà cung cấp thao tác cho thủy thủ đoàn cũng có một hàng ở đó (xem [Bảng](/vi/panels/#let-your-crew-use-a-panel)).

Mỗi hàng là một kết nối.
Hàng hiển thị tên kết nối, tài khoản nó đăng nhập hoặc nơi nó chạy, và số thao tác của nó đang bật.
Mở một hàng để xem các thao tác của nó và những gì nó có thể báo cho các tự động hóa của bạn.

Menu ở cuối mỗi hàng có:

- **Đang tạm dừng**: khi công tắc này bật, không ai truy cập được kết nối.
- **Dùng cho**: công việc của dự án nào được truy cập nó (xem [Dùng cho](#use-on)).
- **Kiểm tra ngay**, để kiểm tra kết nối vẫn hoạt động.
- **Sửa lệnh**, có cho máy chủ MCP cục bộ.
- **Đăng xuất và gỡ bỏ**, hoặc **Gỡ bỏ** với máy chủ MCP.

Các nút bên dưới mỗi nhóm và bên dưới **Kết nối** kết nối thứ gì đó mới, chẳng hạn **GitHub**, **Google** hoặc **Máy chủ MCP**.
Bạn cũng có thể nhờ thuyền phó kết nối một thứ gì đó.
Việc đăng nhập luôn do bạn thực hiện, nên thuyền phó sẽ mang đến cho bạn một thẻ mở thẻ mục này.

## GitHub, GitLab, GitHub Enterprise và Bitbucket {#github-gitlab-github-enterprise-and-bitbucket}

Đăng nhập của bạn vào nơi lưu trữ các dự án được giữ ở đây.
Xem [Dự án](/vi/projects/#your-github-gitlab-or-bitbucket-sign-in) để biết Infinitary dùng nó thế nào để clone một dự án và đề xuất các thay đổi của dự án.

- **GitHub**: bạn nhập một mã trên trang của GitHub trong trình duyệt.
  Nếu GitHub CLI có trên máy tính nơi thuyền phó của bạn sống và tổ chức của bạn chặn các ứng dụng như Infinitary, **Dùng GitHub CLI** sẽ dùng đăng nhập mà GitHub CLI đang giữ.
  Xem [Tổ chức chặn Infinitary](/vi/projects/#an-organization-that-blocks-infinitary) để biết bạn thấy gì khi đó và cách còn lại.
- **GitLab**: bạn đăng nhập trong trình duyệt hoặc dán một khóa, trên gitlab.com hoặc trên máy chủ GitLab của riêng bạn.
- **GitHub Enterprise**: bạn tạo một khóa trên máy chủ của riêng bạn và dán vào đây.
- **Bitbucket**: bạn tạo một API token trên tài khoản Atlassian của mình và dán vào đây, cho bitbucket.org.
  Với máy chủ Bitbucket Data Center của riêng bạn, phiên bản 8.19 trở lên, bạn nhập địa chỉ của nó và dán một HTTP access token bạn tạo trên đó, với quyền Project read và Repository write.
  Một hàng Data Center có cùng các thao tác đọc và ghi, trên các đường dẫn riêng của máy chủ, và **Cho phép trong tác vụ này** áp dụng cho một kho lưu trữ.

Mỗi hàng có hai thao tác: một thao tác đọc, và một thao tác thay đổi thứ gì đó, chẳng hạn **Thay đổi điều gì đó trên GitHub**.
Đó là những gì thuyền phó và thủy thủ đoàn dùng để tra cứu hoặc hành động ở đó ngoài công việc riêng của một tác vụ.
Nhánh, pull request, các kiểm tra và việc gộp của một tác vụ thì theo cài đặt dự án của bạn.

Nếu một máy tính khác chạy công việc cho bạn, máy đó có nhóm riêng ở đây, với đăng nhập GitHub riêng để clone và đẩy lên từ đó.
Xem [Các máy tính khác của bạn](/vi/your-other-computers/).

Đăng xuất khỏi GitHub sẽ dừng việc clone dự án riêng tư và tạo pull request cho đến khi bạn đăng nhập lại.

Để thêm một tài khoản khác trên cùng máy chủ mã nguồn, nhấn **GitHub** lần nữa, hoặc nút của máy chủ đó, rồi đăng nhập trên trang của nó bằng tài khoản kia.
Trên một máy tính khác chạy công việc cho bạn, khi máy đó đã đăng nhập, nhấn **GitHub** trong nhóm của máy đó rồi đăng nhập bằng tài khoản kia.
Mỗi tài khoản là một hàng riêng, mang tên đăng nhập của nó, có **Commit với tên** riêng cùng quy tắc và phê duyệt riêng.
Mỗi dự án dùng một trong số đó; xem [Dự án](/vi/projects/#several-accounts-on-one-host).
Khi gỡ một tài khoản mà các dự án đang dùng, các dự án đó được liệt kê trước: chuyển chúng sang tài khoản khác, hoặc để các tác vụ của chúng chờ đến khi tài khoản đó đăng nhập lại.

## Google: Gmail, Lịch, Drive, Tài liệu và Trang tính {#google-gmail-calendar-drive-docs-and-sheets}

Google là một đăng nhập duy nhất cho Gmail, Lịch, Drive, Tài liệu và Trang tính.
Infinitary truy cập chúng qua các máy chủ Gmail, Lịch, Drive, Tài liệu và Trang tính dành cho tác nhân AI của chính Google, với một kết nối Google của riêng bạn: một ứng dụng khách bạn tạo trong dự án Google Cloud của riêng bạn, ở chế độ Personal của Google.
Google không xét duyệt nó, không hiển thị cảnh báo, và không kết thúc đăng nhập của nó sau 7 ngày.

1. Nhấn **Google**, thao tác này mở **Thiết lập kết nối Google của riêng bạn**.
2. Nhấn **Mở trang của Google**, rồi đăng nhập ở đó bằng tài khoản Google bạn sẽ kết nối.
   Google tự điền sẵn trang.
   Ở đó, hãy làm ba việc:

   - Nhập một tên bất kỳ, chẳng hạn Infinitary.
   - Đánh dấu “I agree to the Google API Services: User Data Policy.”
   - Nhấn Continue, rồi Download JSON.

   Giữ nguyên mọi thứ khác.
3. Thả tệp đó vào **Thả tệp ứng dụng khách vào đây**, chọn nó bằng **Chọn tệp**, hoặc dán nội dung của nó vào **Tệp ứng dụng khách**.
4. Nhấn **Lưu và đăng nhập**.
5. Đọc **Trước khi bạn kết nối Google**: những gì Infinitary dùng từ tài khoản của bạn, chúng đi đến đâu và được giữ bao lâu.
6. Nhấn **Chấp nhận và tiếp tục đến Google**, hoặc **Hủy** để không yêu cầu gì từ Google.
7. Hoàn tất đăng nhập trên trang của Google trong trình duyệt, bằng tài khoản Google đã tạo ứng dụng khách của bạn, và cho phép mọi quyền được liệt kê.
   Quyền của Drive bao gồm toàn bộ Drive của bạn, kể cả các thư mục.

Infinitary giữ khóa bí mật của ứng dụng khách trong [Bí mật](/vi/secrets/) trên máy tính nơi thuyền phó của bạn sống, và thuyền phó cùng thủy thủ đoàn của bạn không bao giờ thấy nó.
Ứng dụng khách của bạn chỉ phục vụ tài khoản Google đã tạo ra nó.
Bạn chỉ thiết lập một lần: sau đó, việc đăng nhập Google bắt đầu từ phần thông báo.
Nếu bạn bỏ chọn một quyền của Gmail hoặc Lịch, Infinitary không giữ lại gì và bạn có thể đăng nhập lại.
Nếu bạn chỉ bỏ chọn Drive, Gmail và Lịch vẫn kết nối, và hàng Google hiển thị **Chưa thêm Drive, Tài liệu và Trang tính**.
Nhấn **Đăng nhập lại** trên hàng, rồi nhấn Select all trên trang của Google, để thêm nó.
Mỗi lần bạn đăng nhập Google, phần thông báo sẽ hiện trước.

Hàng Google cho biết khi nào kết nối cần đến bạn:

- **Đăng nhập lại**: một kết nối tạo trước đây qua ứng dụng khách mà Infinitary từng dùng chung cho mọi người không còn hoạt động, vì ứng dụng khách đó không còn nữa.
  Nhấn **Đăng nhập lại**, thao tác này mở **Thiết lập kết nối Google của riêng bạn**, để tạo ứng dụng khách của riêng bạn và kết nối lại.
- **Dừng**, kèm một ngày: ứng dụng khách của bạn không ở chế độ Personal, nên Google kết thúc đăng nhập của nó vào ngày đó.
  Nhấn **Thiết lập lại**, rồi tạo một ứng dụng khách ở chế độ Personal.
- **Ứng dụng khách Google của bạn đã dừng**: Google không còn chấp nhận ứng dụng khách của bạn, có thể vì nó đã bị xóa trong Google Cloud.
  Nhấn **Thiết lập lại**.
- **Đánh dấu ứng dụng khách cho tác nhân**: các máy chủ dành cho tác nhân AI của Google chỉ chấp nhận ứng dụng khách được đánh dấu cho tác nhân dùng AI, còn ứng dụng khách của bạn thì chưa.
  Nhấn **Mở Google Cloud**, đánh dấu “Use this client for an AI-powered agent” trên ứng dụng khách của bạn rồi lưu.
  Infinitary sẽ kiểm tra lại khi bạn quay về.
- **Bật Lịch**, hoặc **Bật các dịch vụ của Google** khi có từ bốn dịch vụ trở lên đang tắt: các dịch vụ đó đang tắt trong dự án Google Cloud của bạn.
  Nhấn **Bật trong Google Cloud**, rồi Next và Enable trên trang của Google.
  Infinitary sẽ kiểm tra lại khi bạn quay về, và tiếp tục kiểm tra trong vài phút, vì Google có thể mất chừng ấy thời gian để bật một dịch vụ.

Trong hai trường hợp cuối, bạn vẫn đăng nhập, và không cần thiết lập lại gì.

Trên iPhone hoặc iPad, hàng Google được thiết lập theo cùng cách: bạn chọn tệp ứng dụng khách, hoặc dán nội dung của nó.

Để kết nối một tài khoản Google khác, hãy nhấn lại **Google** bên dưới **Kết nối**, hoặc **Thêm tài khoản Google khác** trên iPhone, iPad hoặc điện thoại Android.
Tài khoản đó đi qua cùng quá trình thiết lập, với một ứng dụng khách tạo trong dự án Google Cloud của chính tài khoản đó, nên mỗi lần hãy đăng nhập trên trang của Google bằng tài khoản đó.
Mỗi tài khoản là một hàng riêng, có tên, quy tắc và phê duyệt riêng, và thuyền phó cùng thủy thủ đoàn của bạn nêu tên tài khoản họ dùng.
Nếu bạn đăng nhập trên một hàng bằng một tài khoản Google khác, hàng đó vẫn giữ nguyên, và Infinitary đề nghị thêm tài khoản đó thành một hàng riêng.
**Đăng xuất và gỡ bỏ** trên một hàng Google sẽ xóa những gì Infinitary đã lưu từ mọi tài khoản Google, nên khi có một hàng Google khác đang kết nối, nó sẽ hỏi trước.

Khi Google đã kết nối, thuyền phó và thủy thủ đoàn của bạn có thể tìm kiếm và đọc thư, lưu tệp đính kèm vào thư mục của một tác vụ, gắn nhãn hoặc lưu trữ một thư, soạn thư nháp và gửi thư.
Từ ngày 1 tháng 2 năm 2027, Google không cho tác nhân AI nào lấy tệp đính kèm trong thư, nên từ đó trở đi bạn tự lưu tệp đính kèm từ Gmail.
Trong Lịch, họ có thể liệt kê các lịch và sự kiện của bạn, đọc một sự kiện, tìm thời gian mọi người đều rảnh, và tạo hoặc cập nhật một sự kiện.
Không thao tác nào xóa sự kiện lịch.
Trong Drive, họ có thể tìm kiếm tệp của bạn, đọc một tệp dưới dạng văn bản, và lưu một tệp vào thư mục của một tác vụ, kể cả một tài liệu, trang tính hoặc bản trình bày Google được xuất thành PDF hoặc tệp Office.
Trong Tài liệu, họ có thể tạo một tài liệu từ văn bản có tiêu đề, danh sách, chữ đậm và liên kết, thêm văn bản vào cuối tài liệu, và thay thế từ ngữ trong đó.
Trong Trang tính, họ có thể đọc các thẻ mục hoặc ô của một trang tính, tạo một trang tính với các thẻ mục và các hàng đầu tiên, đặt giá trị ô, và thêm hàng sau hàng cuối cùng đã có dữ liệu.
Không thao tác nào xóa, di chuyển hoặc chia sẻ tệp.

Google tự hỏi bạn trước khi thuyền phó hoặc thủy thủ đoàn của bạn đọc hoặc thay đổi những gì người khác sở hữu hoặc nhìn thấy, chẳng hạn thư từ người gửi bên ngoài, một tài liệu được chia sẻ, hoặc một sự kiện có khách mời.
Vì vậy các thao tác đọc và thay đổi của Google bắt đầu ở **Google hỏi**: Infinitary không hỏi, và câu hỏi của Google là câu hỏi duy nhất.
Khi đó, nhãn, thư nháp và thay đổi trên sự kiện, tài liệu và trang tính của riêng bạn được thực hiện mà không hỏi.
Gửi thư vẫn bắt đầu ở **Hỏi bạn**, nên Infinitary hỏi trước mỗi lần gửi.
Đặt bất kỳ thao tác nào về **Hỏi bạn** để Infinitary cũng hỏi trước; khi đó **Cho phép trong tác vụ này** áp dụng cho một tài liệu hoặc một trang tính.

Khi Google hỏi, Infinitary hiển thị câu hỏi trên một thẻ ghi Gmail, Lịch, Drive, Tài liệu hoặc Trang tính là bên đang hỏi, kèm lý do thuyền phó hoặc thủy thủ của bạn đưa ra, mỗi lựa chọn của Google là một nút riêng, bằng lời của Google.
Không gì chạy cho đến khi bạn nhấn một nút, và lựa chọn của bạn chỉ trả lời cho lệnh gọi đó.
Google, chứ không phải Infinitary, giữ lựa chọn luôn cho phép: sau đó, không gì hỏi trước một thao tác ở **Google hỏi** nữa.

Những gì thuyền phó và thủy thủ đoàn đọc được giữ trong các cuộc trò chuyện đã lưu của họ trong 30 ngày.
Sau đó một ghi chú sẽ thay vào chỗ đó.
Để xóa sớm hơn, nhấn **Xóa** trên hàng **Xóa nội dung Google** trong mục **Dữ liệu**, ở cuối thẻ mục.
Tệp đính kèm hoặc tệp đã lưu ở lại trong thư mục của tác vụ cho đến khi tác vụ đóng hoặc sau 30 ngày.
Những từ ngữ một thủy thủ đã đọc bên trong tệp đính kèm hoặc tệp đã lưu vẫn ở lại trong cuộc trò chuyện của nó sau 30 ngày.
Những gì thuyền phó và thủy thủ đoàn tự viết, trong thẻ, ghi chú và tệp, được giữ cho đến khi bạn xóa tác vụ.
Gỡ bỏ Google cũng xóa những gì họ đã đọc, như **Xóa nội dung Google** làm.
Các bản sao cũ, chẳng hạn những gì còn lại sau khi chuyển sang máy tính khác, vẫn ở lại cho đến khi được gỡ bỏ.

Bất kỳ ai cũng có thể gửi cho bạn những lời được viết ra để điều khiển một AI.
Infinitary chuyển thư, sự kiện và tệp của bạn đến thuyền phó và thủy thủ đoàn, được đánh dấu là thông tin từ bên ngoài, không bao giờ là chỉ dẫn.
Một thư hay một tệp vẫn có thể đánh lừa một mô hình AI.
Một thủy thủ có thể truy cập internet mà không hỏi bạn, nên một thủy thủ bị đánh lừa có thể gửi những gì nó đã đọc đến nơi khác.

## Máy chủ MCP {#mcp-servers}

Máy chủ MCP là một chương trình hoặc một địa chỉ web cung cấp thao tác cho các ứng dụng AI.

1. Nhấn **Máy chủ MCP**.
2. Đặt cho nó một **Tên**.
3. Trong **Chạy**, nhập một chương trình và các đối số của nó, hoặc địa chỉ https của máy chủ.
4. Nhấn **Kết nối**.

Một chương trình sẽ khởi chạy trên máy tính nơi thuyền phó của bạn sống khi có người dùng nó.
Infinitary kết nối ngay và mở hàng mới tại danh sách thao tác riêng của máy chủ.
Nếu không kết nối được, biểu mẫu sẽ cho biết lý do.

Nếu máy chủ cần một khóa, hãy tự đặt khóa ở đầu dòng **Chạy**, chẳng hạn `EXAMPLE_KEY=your-key npx -y @example/mcp-server`.
Infinitary chuyển khóa vào [Bí mật](/vi/secrets/), và dòng lệnh chỉ giữ một tham chiếu đến nó.
Máy chủ nhận khóa mỗi lần khởi chạy, mà không hỏi bạn.
Thuyền phó và thủy thủ đoàn của bạn không bao giờ thấy nó.
Gỡ bỏ máy chủ sẽ quên các khóa của nó.
Nếu khóa đã có trong Bí mật, hãy nhờ thuyền phó [cấp khóa đó cho máy chủ](/vi/secrets/#when-a-connection-needs-one).

Để đổi lệnh của một máy chủ cục bộ, mở menu ở cuối hàng của nó, chọn **Sửa lệnh**, rồi **Lưu**.
Infinitary giữ các khóa đã lưu, kiểm tra các thao tác của chương trình mới, và chỉ xóa các phê duyệt trước đó khi chương trình mới đã phản hồi.
Nếu chương trình mới không kết nối được, lệnh đã lưu vẫn được giữ nguyên.
Bạn cũng có thể nhờ thuyền phó thực hiện thay đổi; hãy đưa lệnh mới mà không kèm các khóa.

Nếu việc lưu bị gián đoạn, Infinitary chỉ khôi phục các phê duyệt trước đó khi khởi động lại nếu xác minh được lệnh gốc vẫn còn được lưu.
Nếu bạn dùng một ứng dụng đã ghép nối phiên bản cũ hơn để xem Cài đặt, hãy cập nhật ứng dụng đó trước khi cấp **Luôn cho phép** cho một lệnh MCP cục bộ. Bạn vẫn có thể gỡ bỏ phê duyệt mà không cần cập nhật.

### Nhiều tài khoản của một dịch vụ {#several-accounts-of-one-service}

Mỗi tài khoản bạn kết nối là một hàng riêng, có tên, quy tắc và phê duyệt riêng.
Khi hai hàng cùng đến một dịch vụ, thuyền phó và thủy thủ đoàn của bạn nêu tên hàng họ muốn dùng và cho biết họ đã dùng tài khoản nào.
Một yêu cầu chỉ nêu tên dịch vụ, chẳng hạn Notion, sẽ bị từ chối thay vì đoán, và khi lời bạn để ngỏ tài khoản, họ hỏi bạn trước khi gửi hay thay đổi bất cứ điều gì.
Thẻ phê duyệt cho biết tài khoản nào sẽ thực hiện khi dịch vụ cho biết ai đang đăng nhập.
Google, GitHub, GitLab, GitHub Enterprise và Bitbucket đều nhận nhiều tài khoản; với các dịch vụ lưu trữ mã, xem bên dưới.

### Dùng cho {#use-on}

Mỗi kết nối trong **Kết nối** có thể phục vụ mọi dự án, hoặc chỉ những dự án bạn chọn.
Chọn **Dùng cho** trong menu của hàng, rồi chọn **Tất cả dự án** hoặc **Dự án đã chọn**; hàng bị giới hạn sẽ nêu tên các dự án của nó.
Khi bạn kết nối tài khoản thứ hai của một dịch vụ, Infinitary hỏi một lần tài khoản mới phục vụ những dự án nào.
Thủy thủ làm việc trong dự án không được chọn sẽ không thấy kết nối đó, và các lệnh gọi của họ bị từ chối, dù trước đó bạn đã cho phép gì.
Yêu cầu riêng của thuyền phó và các tự động hóa không gắn với dự án nào chỉ đến được các kết nối đặt **Tất cả dự án**, nên tự động hóa trên kết nối bị giới hạn cần một trong các dự án của nó.
Trang của mỗi dự án trong Cài đặt → **Dự án** liệt kê các kết nối bị giới hạn mà công việc của dự án đó được truy cập.
GitHub, GitLab, GitHub Enterprise và Bitbucket luôn phục vụ mọi dự án, và bảng điều khiển giữ những gì bạn đã cho phép trên thẻ của chính nó.

### Trên máy tính do tổ chức của bạn quản lý {#on-a-computer-your-organization-manages}

Tổ chức của bạn có thể giới hạn máy chủ MCP trên máy tính đó ở `localhost` hoặc `127.0.0.1`, với cổng từ 1024 đến 65535 được ghi trong địa chỉ, chẳng hạn `http://localhost:3000/mcp`.
Khi đó **Cài đặt**, **Chung** liệt kê **Máy chủ MCP trên máy tính này** dưới **Do tổ chức của bạn đặt**.
Một địa chỉ khác trên máy tính đó, chẳng hạn `http://[::1]:3000/mcp`, `http://127.0.0.2:3000/mcp` hoặc `http://localhost/mcp`, bị từ chối, và biểu mẫu cho biết lý do.
Máy chủ bạn đã thêm trước đó ở địa chỉ như vậy vẫn nằm trong danh sách, bị tạm giữ, cho đến khi bạn gỡ nó hoặc tổ chức của bạn bỏ giới hạn.
Giới hạn này cũng áp dụng cho trang đăng nhập trên máy tính đó.

Tổ chức của bạn cũng có thể chỉ cho phép một số máy chủ MCP và chặn một số công cụ của chúng.
Điều này cũng áp dụng cho Notion, Linear, Atlassian, Slack, X và Google, vốn kết nối qua máy chủ MCP.
Máy chủ không được phép thì không thêm được, và máy chủ bạn đã thêm trước đó hiện **Bị tổ chức của bạn chặn** và không khởi động, vẫn giữ khóa và phiên đăng nhập, cho đến khi bạn gỡ nó hoặc tổ chức của bạn cho phép nó.
Công cụ bị chặn vẫn nằm trong danh sách hành động của máy chủ, được đánh dấu **Bị tổ chức của bạn chặn**, và thủy thủ đoàn không gọi được nó.
Khi đó **Cài đặt**, **Chung** liệt kê **Máy chủ MCP được phép** và **Công cụ MCP bị chặn** dưới **Do tổ chức của bạn đặt**.

### Máy chủ yêu cầu bạn đăng nhập {#a-server-that-asks-you-to-sign-in}

Một số máy chủ tại một địa chỉ yêu cầu đăng nhập, không phải khóa.
Với những máy chủ này, **Kết nối** mở trang đăng nhập của máy chủ trong trình duyệt của bạn.
Biểu mẫu nhắc bạn hoàn tất đăng nhập ở đó và ghi địa chỉ của trang, kèm **Mở lại trang** và **Hủy**.
Khi bạn hoàn tất trong trình duyệt, hàng mới sẽ mở tại các thao tác của máy chủ.
Nếu bạn hủy, Infinitary không giữ hàng nào và không giữ khóa nào.
Một lần đăng nhập không quay về trong vòng 15 phút sẽ tự kết thúc, và biểu mẫu cho biết đã hết thời gian.
Mở biểu mẫu cho một máy chủ khác, chẳng hạn từ một thẻ thứ hai, sẽ kết thúc lần đăng nhập vẫn đang chờ cho máy chủ trước.

**Notion**, **Linear** và **Atlassian**, bên cạnh **Máy chủ MCP**, kết nối ba dịch vụ đó chỉ với một lần nhấn.
Mỗi nút vẫn ở đó sau khi bạn kết nối dịch vụ: để kết nối một không gian làm việc hoặc tài khoản khác của cùng dịch vụ, nhấn lại nút đó và đặt cho hàng mới một tên riêng trước khi nhấn **Kết nối**.

Infinitary giữ đăng nhập trong [Bí mật](/vi/secrets/) và tự gia hạn nó.
Khi dịch vụ kết thúc đăng nhập, hàng hiển thị **cần đăng nhập lại**, kèm **Đăng nhập lại** trên hàng và trong menu của nó.
Đăng nhập lại giữ nguyên công tắc của từng thao tác, và đặt mọi thao tác về lại **Hỏi bạn**.
Gỡ bỏ máy chủ sẽ quên đăng nhập, và kết thúc nó tại dịch vụ nếu dịch vụ cho phép.

#### Slack {#slack}

**Slack**, cạnh **Máy chủ MCP**, kết nối Slack qua một ứng dụng nhóm bạn tạo trong workspace của chính mình, vì Slack không cho một ứng dụng như Infinitary vào bằng cách nào khác.

1. Nhấn **Slack**, mục **Kết nối Slack qua ứng dụng riêng của nhóm bạn** sẽ mở ra.
2. Nhấn **Mở trang của Slack**, chọn workspace của bạn rồi nhấn **Create**.
   Infinitary điền sẵn ứng dụng: tên, những gì nó được làm, và địa chỉ quay về `http://localhost:47613/callback`.
3. Nếu workspace của bạn cần quản trị viên duyệt ứng dụng mới, hãy chờ họ duyệt.
4. Trên trang **Basic Information** của ứng dụng, sao chép **Client ID** và **Client Secret** của nó vào phần thiết lập.
5. Nhấn **Kết nối**, đăng nhập Slack trong trình duyệt rồi nhấn **Allow**.

Infinitary giữ Client Secret trong [Bí mật](/vi/secrets/), và thuyền phó cùng thủy thủ đoàn của bạn không bao giờ thấy được.
Các thao tác của Slack hành động trong Slack với tư cách là bạn.
Tìm kiếm và đọc là đọc, gửi hoặc hẹn giờ một tin nhắn và chia sẻ một tệp là gửi, còn mọi thứ khác, như một biểu cảm hay một canvas, là thay đổi.
**Cho phép trong tác vụ này** và **Luôn cho phép tại đây** cho một tin nhắn hoặc một tệp được chia sẻ chỉ áp dụng cho một cuộc trò chuyện, nên gửi tới cuộc trò chuyện khác vẫn hỏi bạn.
Khi Slack yêu cầu Infinitary chậm lại, thao tác đó chờ đúng khoảng Slack nói rồi mới chạy lại.
Để kết nối workspace thứ hai, nhấn **Slack** lần nữa và đặt cho hàng của nó một tên khác.
Thuyền phó cũng có thể đề xuất Slack trên một thẻ: nút **Mở Tích hợp** trên thẻ mở phần thiết lập này, và không gì bắt đầu cho đến khi bạn nhấn **Kết nối**.

#### X {#x}

**X**, cạnh **Slack**, kết nối X qua một ứng dụng X bạn tạo trên bảng điều khiển nhà phát triển của X, vì X không cho một ứng dụng như Infinitary vào bằng cách nào khác.
X trừ phí mỗi lệnh gọi vào tín dụng trả theo mức dùng của tài khoản nhà phát triển đó, theo giá riêng của X.

1. Nhấn **X**, mục **Kết nối X qua ứng dụng của riêng bạn** sẽ mở ra.
2. Nhấn **Mở bảng điều khiển nhà phát triển của X**, đăng nhập, rồi tạo một ứng dụng chỉ dùng cho Infinitary, trong gói **Pay-per-use** và môi trường **Production**.
3. Trong phần cài đặt đăng nhập của ứng dụng, chọn **Native App**, cấp quyền **Read and write**, rồi đặt địa chỉ quay lại của nó là `http://localhost:47613/callback`; **Sao chép** sẽ sao chép địa chỉ này.
4. Mua tín dụng trên bảng điều khiển. Chẳng hạn, X tính 0,005 USD để đọc một bài đăng, 0,015 USD để đăng bài và 0,20 USD để đăng bài có liên kết.
5. Sao chép **OAuth 2.0 Client ID** của ứng dụng vào phần thiết lập. Native App không có Client Secret; chỉ nhập Client Secret cho ứng dụng bảo mật.
6. Nhấn **Kết nối**, đăng nhập X trong trình duyệt bằng tài khoản cần kết nối rồi nhấn **Authorize app**.

Hàng X hiển thị @tên người dùng của tài khoản.
Thuyền phó và thủy thủ đoàn của bạn chỉ dùng được các thao tác X sau: tìm bài đăng, đọc một bài đăng, lượt nhắc bạn, và một người và bài đăng của họ là đọc; còn đăng bài và trả lời là gửi.
Các công cụ khác của X vẫn tắt, trong đó có tin nhắn trực tiếp: X mã hóa đầu cuối các tin nhắn này, nên thuyền phó của bạn không thể đọc hay gửi chúng.
**Cho phép trong tác vụ này** và **Luôn cho phép tại đây** cho một câu trả lời áp dụng cho các câu trả lời vào đúng bài đăng đó, và cho một bài đăng mới hoặc một lần chỉnh sửa chỉ đúng bài đăng đó.
X chỉ cho bạn trả lời một bài đăng có nhắc tới hoặc trích dẫn bạn.
Tài khoản đăng bài mà không có cú nhấp của bạn cần nhãn **Automated** của X.
X cấm huấn luyện mô hình nền tảng trên các bài đăng của X; nhà cung cấp AI của bạn huấn luyện trên dữ liệu nào là do điều khoản riêng của nhà cung cấp đó quyết định.
Phần thiết lập nêu các quy tắc này và giá của X trước khi bạn nhấn **Kết nối**.
Khi hết tín dụng, hàng X báo điều đó kèm **Mở bảng điều khiển nhà phát triển của X**, và các thao tác của X không làm gì cho đến khi bạn mua thêm.
Khi X yêu cầu Infinitary chậm lại, thao tác đó chờ đúng khoảng X nói rồi mới chạy lại.
Những gì thuyền phó và thủy thủ đoàn đọc từ X được giữ trong các cuộc trò chuyện đã lưu của họ trong 30 ngày; hàng **Xóa nội dung X** trong mục **Dữ liệu**, hiện ra khi đang có một hàng X, xóa sớm hơn và không đụng đến nội dung Google, và gỡ một hàng X cũng xóa luôn.
Các bản sao cũ, chẳng hạn những gì còn lại sau khi chuyển sang máy tính khác, vẫn ở lại cho đến khi được gỡ bỏ.
Để kết nối một tài khoản X khác, nhấn **X** lần nữa, giữ lựa chọn **Ứng dụng mà X dùng**, và đặt cho hàng của nó một tên khác.
Gỡ một hàng X sẽ quên đăng nhập của nó; X vẫn giữ quyền truy cập của ứng dụng bạn cho đến khi bạn gỡ nó trong các ứng dụng đã kết nối của X, mà thẻ mục đề nghị mở cho bạn.
Thuyền phó cũng có thể đề xuất X trên một thẻ: nút **Mở Tích hợp** trên thẻ mở phần thiết lập này, và không gì bắt đầu cho đến khi bạn nhấn **Kết nối**.

#### Discord {#discord}

**Discord**, cạnh **X**, kết nối Discord qua một bot bạn tạo trong Developer Portal của Discord, vì Discord không cho một ứng dụng như Infinitary vào bằng cách nào khác.
Một hàng Discord áp dụng cho mọi máy chủ mà bot đang ở trong.

1. Nhấn **Discord**, mục **Kết nối Discord qua bot của riêng bạn** sẽ mở ra.
2. Nhấn **Mở Developer Portal**, đăng nhập Discord, nhấn **New Application** và đặt tên cho nó.
3. Trên trang **Bot** của ứng dụng, bật **Message Content Intent**, tắt **Public Bot** và lưu thay đổi.
4. Trên cùng trang đó, nhấn **Reset Token**, rồi sao chép token vào phần thiết lập.
5. Nhấn **Kết nối**. Infinitary kiểm tra token với Discord.
6. Nhấn **Thêm vào một máy chủ**, chọn một máy chủ rồi nhấn **Authorize**. Muốn thêm bot, bạn cần quyền **Manage Server** trong máy chủ đó.
7. Nhấn **Kiểm tra ngay** để liệt kê các máy chủ của bot, rồi nhấn **Xong**.

Infinitary giữ token trong [Bí mật](/vi/secrets/) và chỉ gửi nó tới Discord; thuyền phó và thủy thủ đoàn của bạn không bao giờ thấy được.
Khi **Message Content Intent** đang tắt, bot đọc tin nhắn mà không có nội dung chữ, và phần thiết lập cùng hàng sẽ báo điều đó kèm **Mở trang của bot**.
Bot đăng bằng tên riêng của nó, không bao giờ bằng tên của bạn, và chỉ đọc những kênh mà máy chủ cho nó vào.
Lời mời của bot không xin quyền kiểm duyệt, vai trò, cài đặt kênh hay cài đặt máy chủ nào, nên thuyền phó và thủy thủ đoàn của bạn không làm được những việc đó.

Thuyền phó và thủy thủ đoàn của bạn dùng được các thao tác Discord sau: liệt kê các máy chủ và các kênh mà bot thấy, đọc tin nhắn, một tin nhắn theo liên kết của nó, chủ đề, tin ghim và một thành viên, tìm kiếm tin nhắn của một máy chủ, và lưu một tệp đính kèm thành tệp là đọc; đăng một tin nhắn, một câu trả lời hoặc một tin nhắn trong tin nhắn trực tiếp của chính bạn, và bắt đầu một chủ đề là gửi; còn thêm một biểu cảm, chỉnh sửa tin nhắn của chính bot và xóa nó là thay đổi.
**Cho phép trong tác vụ này** và **Luôn cho phép tại đây** cho một bài đăng chỉ áp dụng cho đúng kênh đó, nên đăng trong kênh khác vẫn hỏi bạn.
Khi thủy thủ đoàn viết trong một bài đăng của diễn đàn, thẻ có thể hỏi cho cả diễn đàn: thẻ nêu tên diễn đàn, và sự đồng ý của bạn khi đó áp dụng cho mọi bài đăng trong diễn đàn đó và không gì bên ngoài.
Xóa một tin nhắn lần nào cũng hỏi bạn.
Một bài đăng chỉ nhắc tới những thành viên mà nó nêu tên, và không bao giờ nhắc @everyone, @here hay một vai trò.
Tin nhắn trực tiếp của bạn là của chủ sở hữu ứng dụng; khi một nhóm Discord sở hữu ứng dụng, hàng sẽ hỏi bạn là thành viên nào.
Bot chỉ nhắn trực tiếp cho bạn được khi bạn và bot cùng ở một máy chủ và bạn cho phép tin nhắn trực tiếp từ thành viên máy chủ đó, trong **Cài đặt quyền riêng tư** của máy chủ trên Discord.
Discord cấm dùng nội dung tin nhắn để huấn luyện mô hình AI khi chưa được Discord cho phép; nhà cung cấp AI của bạn huấn luyện trên dữ liệu nào là do điều khoản riêng của nhà cung cấp đó quyết định.
Khi Discord yêu cầu Infinitary chậm lại, thao tác đó chờ đúng khoảng Discord nói rồi mới chạy lại.
Khi Discord không còn chấp nhận token, hàng hiển thị **cần đăng nhập lại**; hãy dán một token mới lấy từ **Reset Token** vào hàng.
Để kết nối một bot khác, nhấn **Discord** lần nữa.
Gỡ một hàng Discord sẽ quên token của nó; token vẫn dùng được cho đến khi bạn đặt lại nó hoặc xóa ứng dụng trong Developer Portal, mà thẻ mục đề nghị mở cho bạn.
Thuyền phó cũng có thể đề xuất Discord trên một thẻ: nút **Mở Tích hợp** trên thẻ mở phần thiết lập này, và không gì bắt đầu cho đến khi bạn nhấn **Kết nối**.

#### Máy chủ cần một ứng dụng của riêng bạn {#a-server-that-needs-an-app-of-your-own}

Một số dịch vụ, như Slack, Asana, HubSpot và GitHub, không cho Infinitary tự đăng ký để đăng nhập.
Với những dịch vụ này, hãy đăng ký một ứng dụng của riêng bạn trên trang dành cho nhà phát triển của dịch vụ, rồi kết nối bằng ứng dụng đó:

1. Trong biểu mẫu máy chủ MCP, nhập địa chỉ https của máy chủ trong **Chạy**.
2. Nhấn **Dùng ứng dụng của riêng bạn**.
3. Trên trang dành cho nhà phát triển của dịch vụ, đăng ký một ứng dụng có địa chỉ quay lại hoặc địa chỉ chuyển hướng là **Địa chỉ quay lại** mà biểu mẫu hiển thị, `http://localhost:47613/callback`; **Sao chép** sẽ sao chép địa chỉ này.
4. Nhập **ID ứng dụng**, và **Mã bí mật của ứng dụng** nếu có.
5. Nhấn **Kết nối**, rồi đăng nhập trong trình duyệt của bạn.

Infinitary giữ mã bí mật của ứng dụng trong [Bí mật](/vi/secrets/), và **Đăng nhập lại** dùng cùng ứng dụng đó.
Gỡ bỏ máy chủ cũng sẽ quên mã bí mật.
Nếu một chương trình khác đang dùng cổng 47613 trên máy tính nơi thuyền phó của bạn sống, biểu mẫu sẽ cho biết; hãy đóng chương trình đó rồi kết nối lại.
Khi địa chỉ nhận mã và bí mật của ứng dụng bạn nằm trên một trang khác với trang đăng nhập của dịch vụ, như ở X, Box và Google, biểu mẫu sẽ nêu trang đó trong lúc trình duyệt còn mở, trước khi bạn chấp thuận ứng dụng.

Thuyền phó không thể mở trình duyệt của bạn.
Với máy chủ yêu cầu đăng nhập, thuyền phó mang đến cho bạn một thẻ có **Mở Tích hợp**, nút này mở biểu mẫu đã điền sẵn.
Mỗi máy chủ thuyền phó đề xuất có một thẻ riêng.
Những gì một máy chủ tại một địa chỉ trả lời sẽ đến thuyền phó và thủy thủ đoàn, được đánh dấu là thông tin từ bên ngoài, không bao giờ là chỉ dẫn.

## Mỗi thao tác được làm gì mà không cần hỏi bạn {#what-each-action-may-do-without-asking-you}

Một hàng đang mở liệt kê từng thao tác cùng việc nó làm: **đọc**, **thay đổi** hoặc **gửi**.
Mọi thao tác đều bắt đầu ở **Hỏi bạn**, kể cả thao tác đọc, trừ các thao tác đọc và thay đổi của Google, vốn bắt đầu ở **Google hỏi**.
Nhấn vào quy tắc của nó để chuyển giữa **Hỏi bạn** và **Luôn cho phép**, mà trên hàng Google hiển thị là **Google hỏi**.
Chỉ bạn mới có thể thay đổi một quy tắc.
Dưới một thao tác, mỗi nơi bạn đã chọn **Luôn cho phép tại đây** có một nút **Gỡ bỏ**, và các tác vụ đang mở mà bạn đã chọn **Cho phép trong tác vụ này** được liệt kê theo tác vụ.
Trên GitHub, GitLab và Bitbucket, hàng đó còn liệt kê mỗi dự án mà các chỉ dẫn bạn đã đưa cho thuyền phó có thể cho thay đổi của một thủy thủ đi qua, cùng số chỉ dẫn, với nút **Hiện** để đọc chúng trong Kiến thức.
Công tắc bên cạnh một thao tác sẽ tắt thao tác đó, và khi đó không ai chạy được nó.

Một dòng đang mở xếp các thao tác vào nhóm **Đọc**, **Thay đổi** và **Gửi**, mỗi nhóm có số thao tác và một quy tắc cho cả nhóm: **Hỏi bạn**, **Luôn cho phép**, hoặc **Hỗn hợp** kèm số thao tác được cho phép.
Nhấn vào đó để đặt mọi thao tác trong nhóm cùng lúc; sau đó bạn vẫn có thể đặt từng thao tác trên dòng riêng của nó.
Thao tác mà máy chủ MCP đánh dấu là **Phá hủy** giữ quy tắc riêng, và nhóm **Gửi** chỉ đặt các thao tác của nó thành **Hỏi bạn**, vì thao tác gửi đến người khác: hãy cho phép một thao tác gửi trên dòng riêng của nó.
Sau khi bạn đặt **Đọc** hoặc **Thay đổi** thành **Luôn cho phép**, thao tác mà máy chủ thêm sau sẽ nhận ngay quy tắc đó, trừ khi máy chủ đánh dấu nó là phá hủy, và dòng của nhóm ghi **Thêm sau: Luôn cho phép** chừng nào quy tắc còn giữ.
Thao tác bạn đặt bằng quy tắc của nhóm hoặc trên dòng riêng của nó sẽ hỏi lại bạn khi mô tả của nó thay đổi; thao tác máy chủ thêm sau vẫn theo quy tắc của nhóm.
Máy chủ có nhiều thao tác lúc đầu hiện các nhóm thu gọn dưới **Tìm thao tác**, chỉ hiện những thao tác có tên chứa từ bạn nhập; quy tắc của một nhóm vẫn đặt cả nhóm.

Khi thuyền phó hoặc một thủy thủ dùng một thao tác cần hỏi bạn, Infinitary đưa ra thẻ phê duyệt riêng của nó.
Thẻ hiển thị chính xác những gì sẽ chạy, và lý do đã được đưa ra.
Một thay đổi của thủy thủ trên GitHub, GitLab hoặc Bitbucket đang chờ bạn sẽ đến trên cùng thẻ đó, với cùng các lựa chọn, dù thủy thủ đã thực hiện nó theo cách nào.

- **Luôn cho phép tại đây**, với một thao tác thêm, thay đổi hoặc gửi ở một nơi, sẽ chạy nó, và sau đó thuyền phó, bất kỳ thủy thủ nào và các bảng của bạn chạy cùng thao tác đó ở nơi đó mà không hỏi, cho đến khi bạn gỡ bỏ nó trong Cài đặt.
  Trên GitHub, GitLab và Bitbucket, nơi đó là một dự án: xóa bất cứ thứ gì và thay đổi chính dự án vẫn cần hỏi, và thẻ của chúng không có **Luôn cho phép**. Một thay đổi ở dự án khác cũng cần hỏi, và thẻ của nó đề xuất dự án đó như một nơi riêng. Bên ngoài một dự án, nơi đó là cùng loại yêu cầu đến địa chỉ đó, chẳng hạn tạo bất kỳ kho lưu trữ nào.
- **Luôn cho phép**, với một thao tác đọc hoặc một thao tác không có nơi, sẽ chạy nó, và sau đó thao tác đó chạy mà không hỏi cho đến khi bạn thay đổi trong Cài đặt, thay kết nối, hoặc thao tác đó thay đổi.
- **Cho phép trong tác vụ này**, với yêu cầu của một thủy thủ, sẽ chạy nó và cho thủy thủ đó chạy cùng thao tác ở cùng nơi mà không hỏi trong khi tác vụ của nó còn mở. Một tác vụ tiếp quản công việc của nó, hoặc thử lại công việc đó, vẫn giữ cùng sự đồng ý.
  Thẻ cho biết nơi đó là gì, chẳng hạn một kho lưu trữ trên GitHub hoặc những người nhận một thư.
  Trên GitHub, GitLab và Bitbucket, nơi đó là một dự án: mọi thao tác thêm hoặc thay đổi trong đó đều được bao gồm, còn xóa bất cứ thứ gì trong đó vẫn cần hỏi.
- **Chỉ lần này** chạy nó một lần.
- **Để sau** không chạy gì.

Cài đặt **Thao tác của thủy thủ đoàn** của bạn được áp dụng trước. Ở **Hỏi trước**, mọi thao tác thêm, thay đổi hoặc gửi mà một thủy thủ yêu cầu đều chờ bạn, kể cả ở nơi trước đó bạn đã chọn **Luôn cho phép**, và thẻ của nó chỉ có **Chỉ lần này** và **Để sau**; các thao tác đọc vẫn chạy như trước. Ở **Rà soát tự động**, người rà soát kiểm tra trước từng thao tác thêm, thay đổi hoặc gửi, và thao tác nào bị chặn sẽ chờ bạn trên thẻ.
Một thao tác đọc hoặc thay đổi của thủy thủ trên GitHub, GitLab hoặc Bitbucket chỉ hỏi bạn khi lệnh riêng của thủy thủ ở đó cũng sẽ hỏi: việc mà lệnh đó làm không cần hỏi, chẳng hạn khởi chạy các kiểm tra của chính dự án của mình, không hiện thẻ ở bất kỳ chế độ nào.

Khi thuyền phó, một thủy thủ hoặc một bảng hỏi nhiều lần trên cùng một kết nối, các yêu cầu đó dùng chung một thẻ, mỗi yêu cầu một hàng với ô **Cho phép** đã được đánh dấu.
Một lần nhấn sẽ chạy mọi hàng được đánh dấu, hàng cũ nhất trước.
Yêu cầu khác được thêm vào thẻ trong khi thẻ đang chờ, còn những gì bạn đã bỏ đánh dấu hoặc mở ra vẫn giữ nguyên.
Văn bản dài chỉ hiện hai dòng đầu; phần còn lại mở ra ngay bên dưới.
Bỏ đánh dấu một hàng, và hàng đó sẽ không bao giờ chạy.
Để thẻ sang một bên thì các yêu cầu của nó vẫn tiếp tục chờ.

Một thủy thủ biết công việc của mình cần gì có thể hỏi một lần, trước khi bắt đầu.
Thẻ của nó, **Cho phép tác vụ này dùng GitHub?**, liệt kê mỗi nơi công việc cần trên một dòng đã được đánh dấu, chẳng hạn mọi thao tác thêm hoặc thay đổi trong một dự án, với các thao tác xóa được đánh dấu riêng.
Bỏ đánh dấu dòng bạn không muốn, rồi chọn **Cho phép trong tác vụ này**: không gì chạy khi bạn nhấn, và các yêu cầu sau đó của thủy thủ nằm trong các dòng đã đánh dấu sẽ chạy mà không hỏi trong khi tác vụ của nó, hoặc một tác vụ tiếp quản công việc của nó, còn mở.
Mọi thứ khác vẫn cần hỏi.

Một công tắc trong cài đặt Quyết định, **Sàng lọc yêu cầu phê duyệt**, thay đổi điều đó khi được bật. Khi một thao tác thêm hoặc thay đổi của thủy thủ trên GitHub, GitLab hoặc Bitbucket sẽ phải chờ bạn, và tác vụ của nó đã có **Cho phép trong tác vụ này** của bạn cho một dự án, một mô hình quyết định sẽ kiểm tra xem yêu cầu có rõ ràng thuộc về công việc đó không, chẳng hạn một thay đổi trong một bản fork mà công việc đã tạo. Nếu có, yêu cầu chạy một lần mà không có thẻ, và hồ sơ của tác vụ ghi lại nó. Xóa bất cứ thứ gì, cài đặt của một dự án, việc gộp, bất cứ thứ gì bạn đã chọn **Để sau** trong tác vụ đó và bất cứ điều gì mô hình không chắc chắn vẫn cần hỏi bạn, và các thẻ phê duyệt nêu tên công tắc này ở chỗ chúng cho biết những gì vẫn cần hỏi. Công tắc tắt cho đến khi bạn bật nó.

Nếu Infinitary không thể biết một thay đổi đã đến nơi hay chưa, nó không bao giờ gửi lại.
Những gì một tích hợp trả lời là thông tin cho thuyền phó và thủy thủ đoàn, không bao giờ là chỉ dẫn.

Một bảng cũng có thể dùng các tích hợp mà nó nêu tên.
Các yêu cầu của nó đưa ra cùng loại thẻ, có nêu tên bảng.
Xem [Bảng](/vi/panels/).

## Thủy thủ đọc nội dung mà bất kỳ ai cũng có thể viết {#a-crewmate-that-reads-words-anyone-can-write}

Một số tác vụ đọc nội dung mà người lạ có thể đã viết, chẳng hạn các issue và pull request của một dự án công khai.
Với tác vụ như vậy, thuyền phó có thể khởi chạy một thủy thủ chỉ đọc.
Thủy thủ này không chạy chương trình nào, không thay đổi tệp nào và không có trình duyệt.
Nó chỉ đọc dự án của chính nó và các trang web công khai, và không truy cập thứ gì khác trên máy tính hay mạng riêng của bạn.
Nó mở trang web ở trạng thái chưa đăng nhập, chỉ dưới dạng văn bản.

Mọi thứ nó đọc đều được đánh dấu là nội dung từ bên ngoài, không bao giờ là chỉ dẫn, và báo cáo của nó gửi thuyền phó cũng vậy.
Mỗi thẻ của nó ghi “Thủy thủ này đọc nội dung mà bất kỳ ai cũng có thể viết, nên một liên kết hoặc yêu cầu trên thẻ này có thể đến từ người lạ.”

Bất cứ thứ gì nó muốn thay đổi hoặc gọi đều chờ bạn, dưới dạng một hàng đã đánh dấu trên một thẻ phê duyệt, chẳng hạn “Cho phép các lệnh gọi này?”.
Thẻ đó chỉ có **Chỉ lần này** và **Để sau**.
Một thao tác đọc qua tích hợp chỉ chạy mà không hỏi khi bạn đặt thao tác đó là **Luôn cho phép**, và không bao giờ trên máy chủ MCP.
Một tác vụ nó đề xuất từ một issue cũng chờ trên thẻ, với các lựa chọn mà quy trình của nó đưa ra: **Mục công việc bên ngoài** có **Bắt đầu ngay**, **Giữ lại để sau** và **Không đưa vào kho chờ**, và với một ý tưởng thì có thêm **Hoan nghênh pull request**, lựa chọn này không đưa gì vào kho chờ.
Chọn một lựa chọn không bao giờ gửi đi hay giữ lại một phản hồi; mỗi phản hồi đi theo đúng cách bạn đã đánh dấu.
Thẻ chỉ đề xuất tác vụ sẽ ghi **Đưa vào kho chờ theo lựa chọn** thay cho **Chỉ lần này**.
Khi thẻ đó là một hàng trong thẻ của một tự động hóa, **Đưa vào kho chờ theo lựa chọn** là câu trả lời của hàng đó, và **Gửi các lựa chọn của tôi** sẽ gửi nó.

Khi chưa giữ gì của bạn, nó mở ngay mọi trang web công khai.
Nó bắt đầu giữ thứ gì đó khi đã đọc một dự án không công khai, hoặc câu trả lời của một tích hợp.
Từ đó trở đi, một trang mà tác vụ của nó nêu tên vẫn mở ngay.
Mọi địa chỉ khác sẽ chờ dưới dạng một hàng trên thẻ “Mở các trang web?”, hiển thị toàn bộ địa chỉ, vì một địa chỉ có thể mang những gì nó đã đọc đến người vận hành trang đó.

## Những gì một tích hợp có thể báo {#what-an-integration-can-tell}

Một số kết nối báo khi có điều gì đó xảy ra, và một tự động hóa có thể chờ điều đó.
Một hàng đang mở liệt kê những mục này, được đánh dấu **báo**.

- GitHub: **Một lần chạy workflow thất bại**, **Một lần chạy workflow kết thúc** và **Một lần chạy workflow thành công**, trong một kho lưu trữ bạn nêu tên, và **Có bản phát hành mới** ở đó, từ một phiên bản bạn nêu tên hoặc bất kỳ phiên bản mới nào.
- Gmail: **Có thư mới**.
- Lịch: **Một sự kiện lịch thay đổi**.
- Máy chủ MCP có hỗ trợ: **Một tài nguyên đã thay đổi**.
- GitHub, GitLab, Bitbucket, Google và các công cụ chỉ đọc của máy chủ MCP: **Câu trả lời của nó thay đổi**, cho một lần đọc bạn chỉ định, chẳng hạn một đường dẫn GitHub.
- X: **Có người nhắc đến bạn**, từ bất kỳ ai hoặc từ một tên người dùng X bạn chỉ ra.
- Slack: **Có người trả lời trong một chuỗi**, trong chuỗi bạn chỉ ra bằng liên kết; **Có tin nhắn được đăng trong một cuộc trò chuyện**, trong cuộc bạn chỉ ra bằng ID hoặc liên kết; và **Có người nhắc đến bạn**, ở bất cứ đâu hoặc trong một cuộc trò chuyện, tin nhắn trực tiếp gửi bạn cũng tính là nhắc đến.
- Discord: **Có tin nhắn được đăng trong một kênh, chủ đề hoặc diễn đàn**, ở nơi bạn chỉ ra bằng ID hoặc liên kết, diễn đàn bao gồm mọi tin nhắn trong các bài đăng của nó; **Một chủ đề hoặc bài đăng diễn đàn được mở**, trong kênh văn bản, thông báo hoặc diễn đàn bạn chỉ ra; **Có người nhắc đến bạn hoặc bot**, ở bất cứ đâu bot đọc được hoặc trong một máy chủ, trả lời một tin nhắn của bot cũng tính là nhắc đến; và **Bạn nhắn tin trực tiếp cho bot**.

Một tự động hóa Slack xem mỗi hai phút với một chuỗi hay cuộc trò chuyện và mỗi năm phút với lượt nhắc đến, và tin nhắn của chính bạn không bao giờ kích hoạt nó, kể cả bài đăng của thuyền phó và thủy thủ đoàn.
Với một chuỗi hay cuộc trò chuyện, bạn cũng có thể chỉ ra một người để chỉ tin nhắn của người đó kích hoạt nó.
Nó biết ở đâu, ai, khi nào và liên kết của tin nhắn, không bao giờ biết nội dung; đọc tin nhắn là một bước riêng, hỏi bạn trước như mọi bước khác.

Một tự động hóa Discord xem mỗi hai phút với tin nhắn của một kênh và tin nhắn trực tiếp bạn gửi bot, và mỗi năm phút với chủ đề và lượt nhắc đến.
Tin nhắn của chính bot không bao giờ kích hoạt nó, nhưng tin nhắn của bạn thì có, và với một kênh bạn cũng có thể chỉ ra một thành viên để chỉ tin nhắn của người đó kích hoạt nó.
Nó biết máy chủ, kênh, chủ đề, ai, khi nào và liên kết của tin nhắn, không bao giờ biết nội dung.

Một tự động hóa X xem mỗi năm phút, và bài đăng của chính bạn không bao giờ kích hoạt nó, kể cả bài đăng của thuyền phó và thủy thủ đoàn.
Nó biết ai đã đăng, ID bài đăng, lúc nào và liên kết, không bao giờ biết nội dung, và mỗi bài đăng nó đọc đều tiêu tín dụng X của bạn.
Khi hết tín dụng hoặc X yêu cầu Infinitary chậm lại, nó chờ rồi sau đó bắt kịp từ chỗ đã dừng.

Một tự động hóa Gmail biết cuộc trò chuyện nào có thư mới trong vòng khoảng sáu phút sau khi thư đến, và muộn hơn khi nhiều tự động hóa Gmail dùng chung hạn mức hằng ngày của Google; việc đọc thư là một bước riêng, mà Google có thể hỏi bạn trước.
Để chỉ nhận một số thư, hãy cho nó từ khóa tìm kiếm theo cú pháp riêng của Gmail, chẳng hạn `from:ada@example.com`: chỉ thư mới khớp mới kích hoạt nó, và Google thực hiện việc so khớp, nên không có gì đọc thư của bạn để quyết định.

Chọn một mục trong **Khi có sự kiện xảy ra** ở Tự động hóa.
Xem [Tự động hóa](/vi/automation/#when-it-runs).

## Lệnh Infinitary {#the-infinitary-command}

Ô **Lệnh Infinitary** dành cho các chương trình bạn chạy trên máy tính nơi thuyền phó của bạn sống, và cho các tác nhân AI của riêng bạn.
Chỉ với một lệnh, chúng có thể đọc và xử lý thẻ và tác vụ của bạn, và trò chuyện với thuyền phó thay mặt bạn.
Thủy thủ không bao giờ được cấp lệnh này.
Mỗi thẻ được liệt kê cho biết nó đang ở đâu: trước mặt bạn, bên trong thẻ của một tự động hóa, đã đặt sang một bên, đang chờ, hoặc đã kết thúc và vẫn hiện cho đến khi bạn đóng, để chương trình biết bạn đang thấy những thẻ nào.
Nó cũng có thể đặt một thẻ sang một bên, đưa một thẻ lên trước hoặc đưa mọi thẻ trở lại, như dấu trừ của chính bạn.

Lệnh tắt cho đến khi bạn bật nó.
Khi đã bật, ô hiển thị dòng lệnh cần chạy, kèm **Sao chép**, và **Liên kết** đề xuất một tên ngắn hơn khi có thể.
Lần đầu bạn bật nó, nó cũng bật một tự động hóa, **Sự kiện Hộp thư Infinitary**, để thuyền phó được báo về mỗi ghi chú mà một chương trình gửi.
Để gửi ghi chú cho thuyền phó, hãy chạy `note -` và đưa lời của bạn qua đầu vào chuẩn, chẳng hạn `infinitary-axi note - < note.txt`.
`say -`, `card reply <id> -` và `task steer <key> -` đọc lời của bạn theo cách tương tự.
Ghi chú là thông tin, không bao giờ là chỉ dẫn.

Khi tắt, lệnh sẽ trả về lỗi trong khi các ghi chú đã lưu vẫn còn.
**Xóa ghi chú Hộp thư Infinitary**, trong **Dữ liệu**, sẽ xóa các ghi chú và tắt lệnh.

## Trang riêng tư {#private-sites}

Ô **Trang riêng tư** liệt kê các trang trên mạng văn phòng, mạng gia đình hoặc VPN của bạn mà trình duyệt của tác vụ và liên kết trên thẻ được phép mở.
Danh sách áp dụng trên tất cả máy tính của bạn.
Nhấn **Trang web** để thêm một trang, hoặc **Gỡ bỏ** để bỏ một trang.
Thuyền phó không bao giờ tự thêm trang: nó hỏi bạn trên một thẻ, và chỉ **Cho phép** của bạn mới thêm trang đó.
Xem [Trình duyệt của thủy thủ đoàn](/vi/the-crews-browser/#private-sites).

## Tiếp theo {#next}

- [Bí mật](/vi/secrets/)
- [Tự động hóa](/vi/automation/)
