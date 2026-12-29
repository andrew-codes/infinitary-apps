---
title: Quy trình
description: Hướng dẫn bằng văn bản mà thuyền phó và thủy thủ đoàn của bạn làm theo cho từng loại công việc, và cách bật hoặc tắt, đọc, tự tạo hoặc thêm quy trình của riêng bạn.
---

Quy trình là hướng dẫn bằng văn bản mà thuyền phó và thủy thủ đoàn của bạn làm theo cho một loại công việc, chẳng hạn lập kế hoạch cho một thay đổi, dạy một bài học hay đặt tên commit.
Quy trình chứa lời văn, ví dụ và ảnh, và không chạy gì trên máy tính của bạn.
Infinitary có sẵn các quy trình riêng, và bạn có thể tạo hoặc thêm quy trình khác.

<img class="picture-dark" src="/pictures/runbooks-dark.webp" alt="Cài đặt, mục Quy trình: danh sách Tích hợp sẵn gồm Quy trình làm việc thường gặp, Đánh giá bàn giao, Quy tắc kiểm thử, Các mức độ kỹ lưỡng, Đặt tên commit và PR, Giao diện gọn gàng và Chương trình, mỗi mục có một mô tả ngắn, nút Xem và một công tắc đang bật." width="1264" height="642" />
<img class="picture-light" src="/pictures/runbooks-light.webp" alt="Cài đặt, mục Quy trình: danh sách Tích hợp sẵn gồm Quy trình làm việc thường gặp, Đánh giá bàn giao, Quy tắc kiểm thử, Các mức độ kỹ lưỡng, Đặt tên commit và PR, Giao diện gọn gàng và Chương trình, mỗi mục có một mô tả ngắn, nút Xem và một công tắc đang bật." width="1264" height="642" />

## Nơi chứa các quy trình {#where-runbooks-live}

Mở **Cài đặt**, rồi chọn **Quy trình**.
Bạn cũng có thể tìm **Mở Quy trình** trong tìm kiếm lệnh.

Mục này có các nhóm sau:

- **Tích hợp sẵn** liệt kê các quy trình đi kèm Infinitary.
- **Của bạn** liệt kê các quy trình bạn đã thêm hoặc đã tạo cùng thuyền phó.
- **Từ các dự án của bạn** liệt kê các quy trình mà các dự án của bạn giữ trong tệp của riêng chúng, theo từng dự án, khi có.
- **Tự tạo quy trình** có **Thư mục quy trình của bạn** và các ví dụ về những gì bạn có thể yêu cầu.

Mỗi hàng hiện tên của quy trình, công dụng của nó và công tắc của nó.

## Bật hoặc tắt một quy trình {#turn-a-runbook-on-or-off}

Dùng công tắc của quy trình để bật hoặc tắt nó.
Bạn cũng có thể nhờ thuyền phó, chẳng hạn “tắt Bài học”.

Thuyền phó của bạn làm theo thay đổi khi đã xong việc đang làm, và mỗi thủy thủ bắt đầu sau đó cũng vậy.
Một thủy thủ đang làm việc vẫn giữ hướng dẫn mà nó đã bắt đầu cùng.

Quy trình đang tắt không hướng dẫn ai, nhưng vẫn nằm trong danh sách để bạn có thể bật lại.

## Các quy trình tích hợp sẵn {#the-built-in-runbooks}

Hầu hết các quy trình tích hợp sẵn bắt đầu ở trạng thái bật.
Bảy quy trình bắt đầu ở trạng thái tắt cho đến khi bạn bật chúng: **Pull request theo lô**, **Bình luận pull request**, **Nhịp kiểm tra**, **Tự cải thiện**, **Dọn dẹp máy tính**, **Kiến trúc nâng cao** và **Kiểm chứng hình thức**.
**Dọn dẹp máy tính** chỉ bắt đầu ở trạng thái tắt khi cài mới: nếu bạn đã dùng Infinitary trước đây, nó giữ cài đặt bạn đã có.

- **Quy trình làm việc thường gặp**: cách thuyền phó tiếp cận việc lập kế hoạch, xây dựng, sửa lỗi và nghiên cứu.
- **Đánh giá bàn giao**: cách các thủy thủ đánh giá các kiểm tra, các bản sửa và khi nào một thay đổi sẵn sàng để gộp, cho công việc đi qua pull request.
- **Quy tắc kiểm thử**: cần kiểm thử gì khi một thủy thủ lập kế hoạch hoặc thay đổi một dự án.
- **Các mức độ kỹ lưỡng**: mỗi mức đòi hỏi gì ở một thay đổi: **Nhanh**, **Mặc định** và **Cẩn thận**.
  Xem [Độ kỹ lưỡng](/vi/tasks-and-crewmates/#rigor).
- **Đặt tên commit và PR**: cách đặt tên commit, pull request và nhánh làm việc.
  Thủy thủ đoàn ưu tiên hướng dẫn của dự án và các chỉ dẫn thường trực có liên quan. Quy trình cung cấp quy tắc mặc định; mẫu trong quy trình cũ không khiến tên bị từ chối.
- **Giao diện gọn gàng**: những điều giữ cho màn hình gọn gàng, chẳng hạn chỉ nói mỗi thông tin một lần và cho mỗi màn hình một nút chính.
  Thủy thủ đọc quy trình này khi công việc của mình thay đổi những gì mọi người nhìn thấy, và lượt rà soát một thay đổi như vậy tìm chính các lỗi đó rồi trả lại lỗi nhỏ để sửa.
  Quy trình này chỉ đến các dự án có tệp dùng để tạo màn hình và các dự án mới có từ mười tệp trở xuống, nên các dự án khác không tốn gì cho nó.
- **Chương trình**: với công việc có thể chia nhỏ bằng một đoạn script, một thủy thủ viết một script ngắn để đưa từng phần thành một tác vụ riêng.
- **Dự án cá nhân nhỏ**: cách thuyền phó thiết lập các dự án nhỏ để giải trí hoặc dùng riêng.
  Xem [Những gì bạn có thể yêu cầu](/vi/what-you-can-ask-for/#a-small-project-for-fun).
- **Bài học**: hướng dẫn và các phần thẻ để học một môn qua nhiều ngày.
  Xem [Những gì bạn có thể yêu cầu](/vi/what-you-can-ask-for/#a-subject-learned-across-days).
- **Pull request theo lô**: gộp các thay đổi bạn đã duyệt lại với nhau thành một pull request theo lô, để các kiểm tra của chúng chỉ chạy một lần.
  Bật quy trình này để chọn pull request theo lô cho một dự án trong Cài đặt → **Dự án**.
  Bảng **Lô** của nó có thể bắt đầu, tạm dừng, tiếp tục và dừng các lô của một dự án.
  Xem [Dự án](/vi/projects/#how-changes-reach-your-project).
- **Bình luận pull request**: một thủy thủ trả lời các bình luận trên pull request của nó cho đến khi pull request được gộp.
  Nó tự sửa những điểm rõ ràng, và đưa những điểm chưa rõ đến bạn dưới dạng một lựa chọn.
- **Mục công việc bên ngoài**: khi công việc trả lời một vấn đề (issue), phiếu hoặc yêu cầu được lưu bên ngoài Infinitary, một tác vụ riêng sẽ trả lời mục đó và đóng nó lại khi công việc đã được phát hành.
  Mỗi lần trả lời hoặc đóng đều chờ bạn nhấn, trừ khi bạn đã cho phép.
  Nó cũng quy định những gì một thủy thủ đang đọc một vấn đề có thể đề xuất và các lựa chọn mà thẻ của nó đưa ra cho bạn, chẳng hạn **Hoan nghênh pull request** cho một ý tưởng: không có gì được đưa vào kho chờ, và thủy thủ xin phép trả lời rằng một pull request sẽ được hoan nghênh, theo cách riêng của dự án.
  Xem [Một bước chờ công việc](/vi/tasks-and-crewmates/#a-step-that-waits-on-work).
- **Nhịp kiểm tra**: khi công việc đã bắt đầu không thật sự tiến triển trong 2 giờ, hoặc sau một khoảng yên lặng dài, thuyền phó xem điều gì đang giữ nó lại, đẩy nó tiếp hoặc hỏi bạn một lần.
  Thuyền phó xem lại mỗi khi thời gian chờ đó tăng gấp đôi, và không bao giờ nhắc lại công việc bạn đã gác lại, trừ khi có gì đó về nó thay đổi.
  Nó mang theo một tự động hóa mà bạn có thể tạm dừng trong Cài đặt → **Tự động hóa**, và tắt quy trình này sẽ gỡ bỏ tự động hóa đó.
- **Tự cải thiện**: các buổi rà soát xem công việc của bạn đã diễn ra thế nào và đề xuất thay đổi cho thiết lập của bạn, mỗi buổi trên một thẻ nơi bạn chọn điều gì xảy ra với từng phát hiện.
  Nó mang theo một buổi rà soát thủy thủ đoàn hằng tuần vào sáng thứ Hai, và một thẻ lập kế hoạch nơi thuyền phó đề xuất cho từng dự án mã của bạn một buổi rà soát phát triển, một buổi rà soát kiến trúc và việc dọn danh sách việc chờ, mỗi việc vào một ngày làm việc riêng.
  Một buổi rà soát chỉ đọc và không thay đổi gì cho đến khi bạn chọn; tắt quy trình này sẽ gỡ bỏ các tự động hóa của nó.
- **Dọn dẹp máy tính**: một lần xem xét chỉ đọc, sau khi bạn đồng ý, và một thẻ để chọn những phần còn sót lại cần dừng.
  Xem [Những gì bạn có thể yêu cầu](/vi/what-you-can-ask-for/#a-look-at-a-computer-under-strain).
  Khi quy trình này bật, Infinitary cũng theo dõi dịch vụ theo dõi thay đổi tệp của macOS trên mỗi máy Mac và hiện một thẻ khi dịch vụ đó dùng quá nhiều bộ nhớ, kèm lựa chọn **Khởi động lại và tự kiểm soát**; khi quy trình này tắt, Infinitary hoàn toàn không kiểm tra dịch vụ đó.
  Tắt quy trình này sẽ hiện một thẻ đề nghị gỡ bỏ việc tự khởi động lại trên mỗi máy Mac đang bật nó.
- **Chuyển bí mật vào**: cách một thủy thủ chuyển bí mật từ một công cụ khác vào **Bí mật** mà không tác nhân nào nhìn thấy giá trị.
  Thủy thủ chỉ đọc quy trình này trong lúc chuyển như vậy.
  Xem [Bí mật](/vi/secrets/).
- **Chuyển từ kunchenguid/firstmate**: cách thuyền phó và một thủy thủ chuyển dự án, công việc đang xếp hàng, sở thích lâu dài và các tệp bí mật từ một thư mục `kunchenguid/firstmate` vào Infinitary mà không thay đổi thư mục đó.
  Xem [Chuyển từ kunchenguid/firstmate](/vi/from-firstmate/).
- **Phản hồi**: gõ `/feedback` và vài từ vào bất kỳ ô tin nhắn nào, và một thủy thủ sẽ soạn một vấn đề (issue) gửi người làm ra Infinitary để bạn đọc và tự đăng.
  Nó mang thông tin về ứng dụng và hệ thống của bạn, không bao giờ có tên, đường dẫn hay dự án của bạn.
- **Chia sẻ**: nhấn **Chia sẻ** ở một bảng hoặc quy trình do bạn tạo, hoặc nhờ thuyền phó, và một thủy thủ sẽ chuẩn bị để ai cũng có thể thêm.
  Một thẻ cho thấy mọi tệp và mục đăng đúng như khi được công khai, và không có gì được gửi trước khi bạn nhấn **Chia sẻ công khai**.
- **Kiến trúc nâng cao**: vẽ sơ đồ các phần của một dự án và cách chúng kết nối, và cho thấy một thay đổi dịch chuyển những gì trên sơ đồ đó.
  Đây là một tính năng thử nghiệm.
- **Kiểm chứng hình thức**: khi một thay đổi tạo ra hoặc thay đổi một quy tắc phải đúng trong mọi trường hợp, chẳng hạn ai được làm gì hay mọi việc được xảy ra theo thứ tự nào, một thủy thủ kiểm tra quy tắc đó với mã thực của dự án bạn, bằng phương pháp mạnh nhất phù hợp: một chứng minh, một lần kiểm tra mọi thứ tự sự kiện hoặc mọi trường hợp đến một giới hạn, hoặc nếu không thì nhiều trường hợp được tạo tự động, và thẻ gộp của nó nêu quy tắc, cách quy tắc được kiểm tra và những gì chưa được kiểm tra.
  Thẻ hiện những điều này trong một khối có nhãn Kiểm chứng hình thức, liệt kê mỗi quy tắc thành một hàng mở đầu bằng cách nó được kiểm tra, chẳng hạn Kiểm thử thuộc tính, đã thử 2.000 trường hợp, và chỉ ghi Chứng minh khi có một chứng minh thật; nhấn vào một hàng để xem lần kiểm tra đã tìm thấy gì, mỗi điểm chưa được kiểm tra có hàng Chưa kiểm tra riêng, và chân thẻ đếm số quy tắc đã kiểm tra.
  Một thay đổi không có quy tắc như vậy chỉ tốn một dòng trong báo cáo của nó.
  Đây là một tính năng thử nghiệm.

Infinitary không cho bạn tắt **Pull request theo lô** khi một dự án đang dùng pull request theo lô, và nêu tên dự án đó.

## Đọc một quy trình {#read-a-runbook}

Nhấn **Xem** bên cạnh một quy trình tích hợp sẵn.
Nút này mở một bản sao chỉ đọc của thư mục quy trình trên máy tính của bạn.
Để thay đổi cách một quy trình tích hợp sẵn hoạt động, hãy nhờ thuyền phó biến nó thành của bạn, như bên dưới.

## Tự tạo quy trình {#make-your-own}

Hãy nhờ thuyền phó, bằng lời của chính bạn.
**Tự tạo quy trình** trong Cài đặt đưa ra các ví dụ, chẳng hạn:

- “Cho mọi thủy thủ một kỹ năng viết ghi chú phát hành bằng lời lẽ đơn giản.”
- “Tạo một quy trình cho thuyền phó biết tôi thích câu trả lời ngắn.”

Một thủy thủ viết quy trình mới vào **Thư mục quy trình của bạn**.
Quy trình đó được liệt kê dưới **Của bạn** và bật ngay, trừ khi bạn yêu cầu nó bắt đầu ở trạng thái tắt.

**Mở thư mục** mở **Thư mục quy trình của bạn** trên máy tính của bạn.
Một thay đổi đối với một quy trình ở đó đến với thuyền phó và thủy thủ đoàn theo cùng cách như một công tắc.

Một quy trình của riêng bạn có thể mang theo các tự động hóa, chẳng hạn “Tạo một quy trình xem lại tuần của tôi vào mỗi sáng thứ Hai.”
Trong khi quy trình đang bật, mỗi tự động hóa được liệt kê trong Cài đặt → **Tự động hóa** là đi kèm với quy trình, và bạn có thể tạm dừng nó ở đó.
Tắt quy trình sẽ gỡ bỏ chúng, và bật lại sẽ mang chúng trở lại cùng lịch sử của chúng.

Một quy trình về một loại tệp có thể chỉ áp dụng cho các dự án có loại tệp đó, chẳng hạn "Tạo một quy trình với các quy tắc cơ sở dữ liệu của chúng ta, chỉ cho các dự án có tệp SQL, và để các lượt rà soát kiểm tra chúng khi một thay đổi chạm đến tệp như vậy."

Một quy trình cũng có thể thêm mục riêng của nó vào thẻ gộp.
Nó giữ một lược đồ cho những gì thủy thủ cung cấp, và mỗi thứ một mẫu cho thẻ và cho pull request, trong thư mục riêng của nó.
Hãy nhờ thuyền phó tạo một quy trình như vậy, chẳng hạn “Tạo một quy trình thêm mục Trình đọc màn hình vào thẻ gộp, liệt kê từng trang được đọc thành tiếng.”
Thẻ gộp tiếp theo sẽ hiện mục đó, không cần cập nhật Infinitary.
Một quy trình có thể vẽ lại bảng Kiểm chứng trực tiếp của thẻ gộp theo cùng cách, chẳng hạn “Tạo một quy trình hiện Kiểm chứng trực tiếp thành một dòng cho mỗi kịch bản.”
Infinitary điền bảng đó từ hồ sơ riêng của nó về những gì đã được kiểm chứng trực tiếp, nên thủy thủ không bao giờ tự viết nó.
Quy trình cũng có thể vẽ lại danh sách các kiểm tra dưới Đã kiểm tra và phần thu gọn Cách đã kiểm tra, chẳng hạn “Tạo một quy trình hiện các kiểm tra thành một bảng.”
Thủy thủ vẫn viết các kiểm tra nó đã chạy, và Infinitary vẽ chúng qua các mẫu của quy trình.

## Biến một quy trình tích hợp sẵn thành của bạn {#make-a-built-in-runbook-yours}

Hãy nhờ thuyền phó sao chép một quy trình tích hợp sẵn, chẳng hạn “Sao chép Quy trình làm việc thường gặp và luôn lập kế hoạch trước khi xây dựng.”

1. Thuyền phó sao chép toàn bộ quy trình vào **Thư mục quy trình của bạn**, dưới một tên mới.
2. Bản sao được liệt kê dưới **Của bạn** và bắt đầu ở trạng thái tắt, nên chưa có gì thay đổi.
3. Tự thay đổi bản sao, hoặc nhờ thuyền phó thay đổi nó.
4. Bật bản sao.
   Quy trình tích hợp sẵn sẽ tắt cùng lúc.

Quy trình tích hợp sẵn vẫn giữ nguyên như cũ.
Để quay lại, hãy tắt bản sao của bạn và bật quy trình tích hợp sẵn.

## Thêm một quy trình người khác đã chia sẻ {#add-a-runbook-someone-shared}

Hãy nhờ thuyền phó thêm một quy trình từ một địa chỉ web hoặc một thư mục, chẳng hạn “Thêm quy trình ở địa chỉ web hoặc thư mục mà ai đó đã chia sẻ.”

Bạn cũng có thể nhờ tìm một quy trình trong danh sách công khai mà mọi người chia sẻ, chẳng hạn “Tìm một quy trình cho ghi chú standup.”
Thuyền phó đề xuất những gì tìm được, rồi thẻ nêu tài khoản GitHub của tác giả và phiên bản trong danh sách.
Cài đặt → **Cộng đồng** hiện cùng danh sách đó, với **Thêm** bên cạnh mỗi mục.

Không có gì được thêm cho đến khi bạn trả lời thẻ của nó, có tiêu đề theo tên quy trình, chẳng hạn “Thêm Ghi chú phát hành?”.
Thẻ nêu quy trình đến từ đâu, ai tạo ra nó, nó chạm tới những gì, và bất kỳ quy trình tích hợp sẵn nào nó sẽ tắt.

- **Thêm** thêm quy trình và bật nó.
- **Không thêm** từ chối nó và xóa những gì đã tải về.

Một thẻ bạn để sang một bên vẫn giữ lời đề nghị đang chờ.
Một bản cập nhật cho quy trình đã thêm sẽ hỏi lại bạn, và [Cập nhật hoặc gỡ bỏ những gì bạn đã thêm](/vi/panels/#update-or-remove-what-you-added) cho biết bạn được báo thế nào.

Để gỡ bỏ một quy trình đã thêm, hãy nhấn **Gỡ bỏ** ở hàng của nó trong **Cài đặt**, **Quy trình**, hoặc nhờ thuyền phó gỡ nó theo tên.
Một quy trình tích hợp sẵn mà nó đã tắt vẫn tắt cho đến khi bạn bật lại.

Chỉ một quy trình tích hợp sẵn hoặc một quy trình của riêng bạn mới mang theo tự động hóa, nên một quy trình đã thêm hoặc quy trình từ một dự án có chứa chúng sẽ hiện lý do, không có công tắc, và không hướng dẫn ai.

Một quy trình trong **Của bạn** mà Infinitary không đọc được sẽ hiện lý do, không có công tắc, và không hướng dẫn ai cho đến khi được sửa.

## Quy trình từ một dự án {#a-runbook-from-a-project}

Một kho lưu trữ có thể giữ các quy trình cho dự án của chính nó trong thư mục `.infinitary` (xem [Tệp của dự án](/vi/project-files/#runbooks)).
Mỗi quy trình được liệt kê dưới **Từ các dự án của bạn**, cùng với kho lưu trữ và phiên bản mà nó lấy từ đó, và bắt đầu ở trạng thái tắt.

Khi bạn bật nó, một thẻ sẽ hỏi bạn trước, chẳng hạn “Thêm Phát hành?”.
Thẻ nêu kho lưu trữ và phiên bản, những gì nó chạm tới và bất kỳ quy trình tích hợp sẵn nào nó tắt cho dự án đó.
**Thêm** bật nó; từ đó trở đi nó hướng dẫn thuyền phó của bạn, và chỉ thủy thủ đoàn của các tác vụ trong dự án đó.

Một thay đổi đối với nó mà bạn đã gộp bằng thẻ gộp của nó sẽ tự có hiệu lực.
Mọi thay đổi khác hiện dưới quy trình cùng từng tệp đã thay đổi, **Trước** và **Sau**, và **Áp dụng**; phiên bản bạn đã thêm tiếp tục hướng dẫn cho đến khi bạn áp dụng thay đổi.

## Từ một máy tính khác {#from-another-computer}

Trên một máy tính điều khiển thuyền phó từ nơi khác, các công tắc thay đổi quy trình ở nơi thuyền phó của bạn sống.
**Xem** và **Mở thư mục** liệt kê các tệp trên máy tính đó để bạn có thể đọc trong cửa sổ này mà không thay đổi chúng.
Xem [Các máy tính khác của bạn](/vi/your-other-computers/).

## Dùng bàn phím {#use-the-keyboard}

Phím Tab đi tới từng nút **Xem** và từng công tắc.
Tìm kiếm lệnh có **Mở Quy trình** và **Mở thư mục quy trình của bạn**, và bạn có thể gán phím cho bất kỳ lệnh nào trong số đó trong Cài đặt → **Bàn phím**.
Xem [Bàn phím](/vi/keyboard/).
