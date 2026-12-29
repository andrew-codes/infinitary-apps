---
title: Tự động hóa
description: Giao cho thuyền phó một yêu cầu chạy theo lịch hoặc khi có sự kiện xảy ra, và tạm dừng, thay đổi hoặc xem lại bất kỳ yêu cầu nào trong Cài đặt.
---

Tự động hóa là một yêu cầu mà thuyền phó nhận được theo lịch.
Bạn viết điều muốn nói với thuyền phó, và chọn thời điểm.
Khi đến lúc, thuyền phó nhận yêu cầu và thực hiện như thể bạn vừa gửi nó.

Bạn có thể tạo một tự động hóa trong Cài đặt, hoặc nói với thuyền phó cần chạy gì và khi nào.

## Nơi chứa các tự động hóa {#where-automations-live}

Mở **Cài đặt**, rồi chọn **Tự động hóa**.
Bạn cũng có thể tìm **Mở Tự động hóa** trong tìm kiếm lệnh.

Danh sách bên trái hiện mọi tự động hóa cùng trạng thái của nó:

- **Đang chạy** sẽ chạy vào thời điểm tiếp theo.
- **Bản nháp** đã được lưu nhưng không bao giờ chạy cho đến khi bạn bật nó.
- **Đang tạm dừng** giữ cài đặt nhưng không chạy.
- **Xong** là một tự động hóa chạy một lần đã chạy và đang chờ thuyền phó xử lý.

Chọn một tự động hóa để đọc hoặc thay đổi nó.
**Tìm tự động hóa** tìm một tự động hóa theo tên, yêu cầu hoặc thời điểm chạy của nó.

## Tạo một tự động hóa {#make-an-automation}

1. Mở **Cài đặt**, rồi **Tự động hóa**, và chọn **Tự động hóa mới**.
2. Đặt **Tên** cho nó, chẳng hạn “Rà soát hằng tuần”.
3. Dưới **Khi nào**, chọn tần suất chạy.
4. Dưới **Dự án**, chọn dự án liên quan, hoặc để **Không thuộc dự án nào**.
5. Dưới **Yêu cầu gửi thuyền phó**, viết yêu cầu.
6. Chọn **Lưu bản nháp** để giữ lại cho sau, hoặc **Bật…** để kiểm tra và bật nó.

**Xem trước** hiện ba thời điểm chạy tiếp theo, và yêu cầu đúng như thuyền phó sẽ nhận được. Với tự động hóa dùng **Câu trả lời của nó thay đổi**, **Đọc một lần** trong **Xem trước** đọc một lần và hiện 10 dòng đầu của câu trả lời cùng tổng số dòng; không lưu gì cả.
Không có gì được gửi đi.

## Khi nào nó chạy {#when-it-runs}

- **Lặp lại** chạy cứ mỗi số phút nhất định, nhiều nhất là 15 phút một lần.
- **Hằng ngày** chạy vào một giờ trong ngày.
- **Vào các ngày đã chọn** chạy vào các ngày trong tuần bạn chọn, vào một giờ trong ngày.
- **Thêm giờ** cho **Hằng ngày** hoặc **Vào các ngày đã chọn** thêm một giờ khác trong ngày, cách các giờ còn lại ít nhất 15 phút, để một tự động hóa và các ghi chú của nó bao quát nhiều lần chạy mỗi ngày.
- **Một lần** chạy vào một ngày giờ duy nhất.
- **Khi có sự kiện xảy ra** chạy mỗi khi có điều gì mới xảy ra, chẳng hạn **Một tác vụ đóng lại**, **Công việc đạt tới một tag**, hoặc một sự kiện từ thứ bạn đã kết nối trong Cài đặt.

**Công việc đạt tới một tag** xảy ra khi một trong các tag của dự án chứa toàn bộ công việc đã gộp của các tác vụ bạn nêu tên, và nó cho biết đó là tag nào. Bạn có thể đưa ra một mẫu tên tag, chẳng hạn `^v[0-9]`, để chỉ những tag có tên khớp mới được tính. Infinitary kiểm tra mỗi 5 phút, và một tag được tạo khi ứng dụng đang đóng sẽ được tính ở lần kiểm tra tiếp theo.

**Câu trả lời của nó thay đổi** theo dõi một lần đọc từ thứ bạn đã kết nối, như một đường dẫn GitHub, một công cụ của máy chủ MCP hay một lần đọc Google, và chỉ chạy khi câu trả lời khác với lần xem trước. Mỗi lần chạy liệt kê các dòng được thêm và số dòng đã mất. **Báo khi** chọn mọi thay đổi hoặc chỉ dòng mới, và **Sau một lần chạy** chờ 15 phút trước lần xem tiếp theo hoặc báo mọi thay đổi. Infinitary xem mỗi phút trên GitHub và GitLab, mỗi 5 phút trên Bitbucket và Google, và chờ lâu như dịch vụ yêu cầu. Một lần đọc cần hỏi bạn trước chỉ được thực hiện khi bạn bật tự động hóa.

Dưới **Khi nào**, Infinitary cho biết một tự động hóa tốn bao nhiêu.
Mỗi lần chạy của **Lặp lại**, **Hằng ngày**, **Vào các ngày đã chọn** hoặc **Một lần** là một lượt của thuyền phó, kể cả khi không có gì thay đổi: mỗi 15 phút là khoảng 96 lượt mỗi ngày.
Một tự động hóa trên **Câu trả lời của nó thay đổi** kiểm tra mà không tốn hạn mức của bạn, và chỉ một thay đổi mới là một lượt, tối đa 4 lượt mỗi giờ với **Chờ 15 phút**.
Để biết điều gì đó sớm hơn mỗi 15 phút, hãy theo dõi câu trả lời của nó thay vì lặp lại một lần kiểm tra.

Một tự động hóa hằng ngày hoặc hằng tuần giữ **Múi giờ** bạn chọn, để nó chạy cùng một giờ dù máy tính của bạn ở đâu.

Mỗi nút **Chèn** bên dưới yêu cầu đặt một chi tiết vào đó, chẳng hạn thời điểm đã định cho lần chạy.
Mỗi chi tiết được điền vào khi yêu cầu được gửi.

## Bật tự động hóa {#turn-it-on}

Một tự động hóa mới từ Cài đặt bắt đầu dưới dạng bản nháp.
Bản nháp không bao giờ chạy.

Khi bạn chọn **Bật…**, trang này cho thấy điều gì sẽ xảy ra trước khi bất cứ thứ gì chạy:

- khi nào nó chạy và theo múi giờ nào,
- dự án và yêu cầu đúng như thuyền phó nhận được,
- những lần chạy tiếp theo,
- chi phí tính bằng lượt của thuyền phó,
- những gì nó gửi đi: yêu cầu và chi tiết lịch của nó được gửi tới gói đăng ký AI của bạn và nằm lại trong cuộc trò chuyện của thuyền phó, và không thứ gì khác có thêm quyền truy cập mới,
- điều gì xảy ra với một lần bị lỡ.

Chọn **Bật** để khởi chạy nó, hoặc **Quay lại** để trở về mà không thay đổi gì.

Thuyền phó cũng có thể tạo tự động hóa.
Một tự động hóa lặp lại do thuyền phó tự tạo sẽ chờ dưới dạng bản nháp cho đến khi bạn bật nó.

## Tạm dừng, thay đổi hoặc xóa {#pause-change-or-delete}

- **Tạm dừng** dừng một tự động hóa đang chạy.
  Một yêu cầu nó chưa kịp gửi sẽ được rút lại.
- **Tiếp tục** khởi chạy lại nó từ thời điểm tiếp theo.
  Nó không chạy bù cho khoảng thời gian đã tạm dừng.
- **Tạm dừng tất cả** tạm dừng mọi tự động hóa đang chạy cùng lúc.
  Nó để nguyên các bản nháp.
  Bạn cũng có thể tìm **Tạm dừng mọi tự động hóa** trong tìm kiếm lệnh.
- **Xóa**, rồi **Xóa vĩnh viễn**, xóa nó cùng lịch sử của nó.
  Các tác vụ và thẻ nó đã dẫn đến vẫn được giữ.

Một tự động hóa do quy trình mang đến, như tự động hóa của Nhịp kiểm tra, có thể tạm dừng và tiếp tục, nhưng không thể thay đổi hay xóa.
Nó biến mất khi bạn tắt quy trình của nó trong **Cài đặt**, rồi **Quy trình**.

## Tự động hóa từ các tệp của một dự án {#automations-from-a-projects-files}

Một dự án có thể giữ các tự động hóa bên cạnh mã của nó, trong thư mục `.infinitary` ở cấp trên cùng của kho lưu trữ.
Mỗi tự động hóa là hai tệp trong `.infinitary/rules`: một tệp `.json` chứa tên và thời điểm chạy, và một tệp `.md` chứa yêu cầu của nó.
Infinitary đọc chúng từ nhánh mặc định của dự án và liệt kê chúng ở đây dưới dạng bản nháp, chỉ chạy khi bạn bật chúng.
Để thay đổi một tự động hóa, hãy thay đổi các tệp của nó: một thay đổi không do Infinitary gộp sẽ chờ **Áp dụng** trên trang của tự động hóa.
Xem [Tệp của dự án](/vi/project-files/#automations) để có một ví dụ, mọi loại lịch và các giới hạn của chúng.

## Khi Infinitary đang đóng {#when-infinitary-is-closed}

Tự động hóa chỉ chạy khi Infinitary đang mở và máy tính đang thức.
Nếu một thời điểm trôi qua khi ứng dụng đang đóng, tự động hóa sẽ chạy một lần khi Infinitary mở lại, và yêu cầu cho biết nó đã lỡ bao nhiêu lần.

## Lịch sử {#history}

Trên trang của một tự động hóa, thẻ mục **Lịch sử** liệt kê các lần chạy của nó, mới nhất trước.
Mỗi lần chạy cho biết tình trạng của nó:

- **Đang chờ**: thuyền phó chưa xử lý nó.
- **Đang thử lại**: thuyền phó chưa thể nhận nó, và nó đang được thử lại.
- **Đã xử lý**: thuyền phó đã xử lý nó.
- **Đã hủy**: nó đã được rút lại trước khi thuyền phó đọc, chẳng hạn vì bạn đã tạm dừng tự động hóa.

Một lần chạy đã xử lý hiện những gì thuyền phó tìm thấy, sau **Tìm thấy:**, và các tác vụ và thẻ nó **Dẫn đến**.
Lịch sử giữ các lần chạy trong 30 ngày.

## Các tác vụ của nó mang lại gì cho bạn {#what-its-tasks-bring-you}

Các tác vụ mà một tự động hóa dẫn đến báo cáo cho thuyền phó, không phải cho bạn.
Điều đó bao gồm các tác vụ thuyền phó khởi chạy cho một lần chạy, và các tác vụ nó đưa vào kho chờ sau đó từ báo cáo của chúng.
Chúng không đưa lên thẻ nào chỉ để báo cho bạn biết chúng đã xong, và không thẻ nào chờ bạn nhấn **Xong**.
Một thẻ từ một trong số chúng chỉ hỏi điều mà chỉ bạn mới có thể đưa ra, chẳng hạn một lời đồng ý hay một lựa chọn, hoặc cho bạn biết điều bạn nên xem.
Thẻ gộp vẫn đến với bạn.

Một tự động hóa hiện câu hỏi của các tác vụ của nó trên một thẻ, mang tên tự động hóa và thời điểm nó chạy.
Mỗi hàng nêu tên tác vụ đang hỏi, với lựa chọn của thủy thủ đoàn đã được đánh dấu sẵn.
Thay đổi bất kỳ lựa chọn nào, rồi chọn **Gửi các lựa chọn của tôi**, hoặc **Để sau** để trả lời không cho mọi hàng.
Một lần chạy sau sẽ thêm các hàng của nó vào cùng thẻ đó khi bạn chưa trả lời.
Thẻ nhận tối đa tám câu trả lời mỗi lần, ít hơn khi câu hỏi dài; phần còn lại chờ trong một phần thu gọn và hiện lên tiếp theo.

Nếu bạn muốn kết quả của một tác vụ hiện thành thẻ, chẳng hạn một bản tóm tắt buổi sáng, hãy nói điều đó trong yêu cầu của tự động hóa.
Nếu bạn tự khởi chạy một trong các tác vụ này, kết quả của nó sẽ quay về với bạn.

## Ghi chú {#notes}

Một tự động hóa có thể giữ **Ghi chú** do các lần chạy của nó viết cho những lần chạy sau, để lần chạy tiếp theo bắt đầu nhanh hơn.
Một thủy thủ làm một tác vụ mà tự động hóa dẫn đến sẽ chỉnh sửa chúng, và bạn cũng có thể chỉnh sửa chúng.
Khi hai tác vụ của nó chỉnh sửa cùng lúc, lần chỉnh sửa đầu tiên được lưu và các dòng mà lần thứ hai thêm vào được chuyển cho tác vụ tiếp theo, tác vụ đó sẽ gộp chúng vào.
Một [thủy thủ đọc những lời mà bất kỳ ai cũng có thể viết](/vi/integrations/#a-crewmate-that-reads-words-anyone-can-write) đọc chúng trong bản giao việc của nó nhưng không bao giờ viết chúng.
Chúng là lời khuyên, không bao giờ là chỉ thị.
**Các phiên bản trước** hiện từng phiên bản cũ và người đã viết nó.

## Vẫn đang chạy {#kept-running}

Bên dưới danh sách, **Vẫn đang chạy** hiện các công việc mà một thủy thủ đã thiết lập theo yêu cầu của bạn và vẫn tiếp tục chạy sau khi tác vụ của chúng đóng lại hoặc chuyển sang máy tính khác.
**Kiểm tra** xem một công việc còn chạy hay không, và **Gỡ bỏ** loại bỏ nó.

## Bảng Tự động hóa {#the-automation-panel}

Khi bạn có một tự động hóa, bảng **Tự động hóa** hiện ở bên cạnh cửa sổ.
Bảng liệt kê trạng thái và lần chạy tiếp theo của từng tự động hóa.
Nhấn vào một tự động hóa để mở nó trong Cài đặt.
Xem [Bảng](/vi/panels/).
