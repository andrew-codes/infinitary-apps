---
title: Khắc phục sự cố
description: Các sự cố thường gặp trong Infinitary, những chữ ứng dụng hiển thị cho từng sự cố, và việc cần làm.
---

Mỗi sự cố dưới đây bắt đầu bằng những chữ Infinitary hiển thị cho bạn.

## Infinitary không phản hồi {#infinitary-is-not-answering}

Hãy chờ nếu các bước vẫn thay đổi. Sau 30 giây ở một bước hoặc tổng cộng 3 phút, hãy thử khởi động lại. Nếu không được, hãy thử khởi động tại đây.
Nếu cửa sổ báo kết nối cục bộ bị từ chối sau khi khởi động, hãy kiểm tra xem phần mềm bảo mật có cho phép Infinitary kết nối cục bộ không.
Trên máy Mac, nếu cửa sổ này báo thuyền phó của bạn không thể tiếp tục chạy nền, hãy nhấn Khởi động tại đây để chạy trong cửa sổ này. Sau đó mở Cài đặt hệ thống › Cài đặt chung › Mục đăng nhập và bật Infinitary nếu đang tắt. Ứng dụng có thể hiện dưới tên Infinitary Labs, Inc.

Sao chép chi tiết lấy tối đa 50 dòng từ run.log. Báo cáo vấn đề này mở bản nháp để bạn xem lại và gửi bằng tài khoản GitHub.
Kiểm tra thông tin riêng tư trong nhật ký đã sao chép trước khi chia sẻ. Bản nháp báo cáo công khai trên GitHub không chứa nhật ký.

## Một gói đăng ký cần bạn đăng nhập lại {#a-subscription-needs-you-to-sign-in-again}

Bạn có thể thấy một thẻ có tiêu đề “Thuyền phó của bạn cần bạn đăng nhập lại”, hoặc một gói đăng ký trong Cài đặt → **Trí tuệ** hiển thị “đăng nhập lại”.
Công việc trên gói đăng ký đó sẽ chờ: “Công việc tạm dừng cho đến khi bạn đăng nhập lại.”

1. Nhấn **Đăng nhập** trên thẻ, hoặc mở Cài đặt → **Trí tuệ**.
2. Đăng nhập vào gói đăng ký đó theo cách nhà cung cấp của bạn yêu cầu.
3. Công việc đang chờ sẽ tự tiếp tục.

Một tác vụ chạy trên máy tính khác dùng thông tin đăng nhập riêng của máy tính đó, nên hãy đăng nhập lại cho máy tính đó, dưới tên của máy.

## Hạn mức gói của bạn đã hết {#your-plans-allowance-ran-out}

Thuyền phó của bạn hiển thị một thẻ có tiêu đề “Thuyền phó của bạn đã dùng hết hạn mức”.
Một phản hồi gửi tới thủy thủ trên gói đăng ký đó hiển thị “Đã lưu, chưa gửi”, kèm thời điểm hạn mức được đặt lại.
Công việc sẽ tự tiếp tục khi hạn mức được đặt lại.
Khi còn lâu mới đặt lại, thuyền phó có thể cho công việc đã bắt đầu tiếp tục sớm hơn, bằng tài khoản khác hoặc mô hình khác cùng mức.
Hãy bảo thuyền phó chờ, hoặc hỏi bạn trước, nếu bạn muốn vậy.

Để tiếp tục sớm hơn:

- Nhấn **Kiểm tra lại hạn mức** nếu bạn đã thay đổi gì đó ở phía nhà cung cấp.
- Nếu lần kiểm tra lại không thấy gì thay đổi, thẻ cũng đề nghị thử lại nhà cung cấp của bạn, chẳng hạn **Thử lại Claude**: lời nhắn của bạn được gửi một lần, và nếu hạn mức vẫn đã dùng hết, thuyền phó sẽ tạm dừng lại.
- Nhấn **Chuyển sang** một nhà cung cấp khác, khi thẻ đề nghị.
- Nhờ thuyền phó của bạn chuyển công việc sang một mô hình khác, hoặc tự [đổi mô hình của tác vụ](/vi/tasks-and-crewmates/#switch-a-tasks-model).

Cài đặt → **Trí tuệ** cho biết hạn mức của từng gói còn lại bao nhiêu, và khi nào được đặt lại.
Với Claude, Codex và OpenCode Go, **Tiếp tục dùng tín dụng** cho phép một tài khoản tiếp tục bằng tín dụng đã thiết lập với nhà cung cấp của bạn.

## Thuyền phó của bạn không trả lời {#your-first-mate-is-not-answering}

Nếu một tin nhắn không nhận được phản hồi nào, một thẻ sẽ hiển thị “Thuyền phó của bạn chưa trả lời tin nhắn của bạn”.
Nhấn **Hỏi lại** để gửi lại một lần nữa, hoặc **Bỏ qua**.

Nếu chính nhà cung cấp không trả lời, một thẻ sẽ cho biết nhà cung cấp đó “hiện không trả lời thuyền phó của bạn”.
Nhấn **Thử lại Claude**, hoặc nút tương tự mang tên nhà cung cấp của bạn, hoặc **Mở cài đặt** để chọn một gói đăng ký khác.
Khi nhà cung cấp gặp sự cố ngắn, Hoạt động sẽ cho biết, và ứng dụng tự thử lại.

Nếu nhà cung cấp từ chối mô hình của thuyền phó ba lần với cùng một lý do, thuyền phó ngừng thử, và thẻ sẽ cho biết điều đó.
Nhấn **Chuyển sang** kèm tên một mô hình khác của cùng tài khoản, hoặc **Mở cài đặt** để tự chọn một mô hình.
Tin nhắn của bạn được giữ lại và được trả lời sau khi chuyển, và mô hình chỉ thay đổi khi bạn nhấn.

## Một thủy thủ đang chờ {#a-crewmate-is-waiting}

Một tác vụ hiển thị **Đang chờ bạn** có một thẻ dành cho bạn.
Mở tác vụ và nhấn **Hiện thẻ**, rồi đưa ra quyết định.

Những chữ khác trên một tác vụ cho biết điều gì đang giữ nó lại:

- “Đang chờ các kiểm tra”: thủy thủ của tác vụ đang chờ các kiểm tra trên pull request của nó.
- “Đang thử lại ở nhà cung cấp”: nhà cung cấp đã thất bại, và ứng dụng tự thử lại.
- “Đang bị kẹt ở nhà cung cấp”: nhà cung cấp đã từ chối cùng một yêu cầu ba lần, và thuyền phó của bạn đang chọn cách xử lý.
- “Đang bị chặn bởi tác vụ khác”: tác vụ sẽ bắt đầu khi tác vụ kia hoàn tất.
- “Đang chờ vì một tác vụ khác đang làm việc”: máy Mac đó còn ít bộ nhớ và mỗi lần chỉ bắt đầu một tác vụ, nên tác vụ này sẽ tự bắt đầu khi tác vụ đang làm việc ở đó tạm dừng hoặc hoàn tất.
- “Đang chờ” kèm một điều gì đó bên ngoài ứng dụng, chẳng hạn bản phát hành của một dự án khác: một phần của kế hoạch đã duyệt sẽ bắt đầu khi điều đó đến.

## Các kiểm tra thất bại trên một pull request {#the-checks-failed-on-a-pull-request}

Khi các kiểm tra thất bại, thủy thủ đã tạo pull request sẽ sửa chúng và mang đến một phiên bản mới.
Khi đó một thẻ gộp đề nghị **Gộp sau khi sửa các sự cố**.
Nếu bạn nhấn nút đó, lệnh gộp của bạn được giữ lại: “Lệnh gộp của bạn đang chờ bản sửa: các kiểm tra đã thất bại.”
Lệnh gộp chạy khi các kiểm tra của bản sửa đạt, hoặc thủy thủ sẽ hỏi lại bạn trên một thẻ mới nếu bản sửa đã thay đổi công việc.
Trên một tác vụ tự động gộp, hoặc khi một chỉ dẫn thường trực của bạn áp dụng cho bản sửa, một bản sửa đã thay đổi công việc sẽ được gộp khi các kiểm tra của nó đạt, mà không hỏi lại bạn.

## Một máy tính khác ngoài tầm với {#another-computer-is-out-of-reach}

Một cửa sổ trên máy tính khác cho biết “Thay đổi tạm tắt cho đến khi” máy tính kia “quay lại. Có thể máy đang ngủ, hoặc ở mạng khác.”
Hoặc: “Infinitary đang đóng trên” máy tính đó.

1. Đánh thức máy tính nơi thuyền phó của bạn ở, và mở Infinitary tại đó.
2. Đưa cả hai máy tính vào cùng một mạng, hoặc cùng một mạng riêng.
3. Trong Cài đặt → **Thiết bị**, nhấn **Thử lại** trên hàng của máy đó.

Nếu một máy tính bạn đã thêm bằng địa chỉ có địa chỉ mới, hãy mở menu của máy, ba dấu chấm trên hàng của nó, và chọn **Đổi địa chỉ**.
Trên Mac, macOS có thể chặn Infinitary khỏi mạng cục bộ cho đến khi có người tại máy Mac đó cho phép.
Khi đó hàng của máy sẽ đề nghị **Thêm bằng địa chỉ** thay thế.
Xem [Các máy tính khác của bạn](/vi/your-other-computers/).

## Một máy tính xuất hiện hai lần {#a-computer-is-listed-twice}

Cài đặt → **Thiết bị** hiển thị cùng một tên hai lần: một hàng trong tầm với, và một hàng ngoài tầm với vẫn còn tác vụ trên đó.
Việc này xảy ra khi một máy tính chạy công việc tham gia lại sau khi công việc đã lưu của nó bị xóa, hoặc sau khi Infinitary được cài mới tại đó.
Hàng trong tầm với hiển thị “Một mục cũ cùng tên và người dùng này đang ngoài tầm với”.

1. Trên hàng trong tầm với, nhấn **Chuyển tiếp các tác vụ về đây**.
2. Đọc những gì sẽ tiếp tục và những gì ở lại, rồi nhấn **Chuyển tiếp các tác vụ**.
3. Mỗi tác vụ tiếp tục từ commit gần nhất mà máy tính nơi thuyền phó của bạn ở đã mang về.
   Hàng cũ sẽ rời khỏi danh sách của bạn khi mọi tác vụ đã được chuyển.

Các commit sau commit đó, những chỉnh sửa chưa commit và các tệp trong thư mục tác vụ cũ sẽ ở lại với mục cũ.
Với một hàng ngoài tầm với không có hàng tương ứng, hãy nhấn **Chuyển tác vụ sang…** và chọn một máy tính.
Xem [Những gì xóa công việc đã lưu của bạn](/vi/update-and-remove/#what-deletes-your-saved-work).

## Cửa sổ ngừng phản hồi {#the-window-stops-answering}

Trước hết hãy chờ một lát.
Nếu cửa sổ vẫn bị treo, hãy thoát Infinitary và mở lại.
Những tin nhắn mà thuyền phó hoặc thủy thủ của bạn chưa xử lý xong sẽ được tiếp tục khi ứng dụng mở.

## Infinitary không thể khởi chạy {#infinitary-could-not-start}

Sau hai lần khởi chạy bị dừng trước khi Infinitary khởi động xong, ứng dụng hiển thị một màn hình có tiêu đề “Infinitary không thể khởi chạy”.
Màn hình cho biết “Ứng dụng đã dừng hai lần trước khi khởi động xong. Công việc đã lưu của bạn không bị thay đổi.”

- **Thử lại** khởi chạy Infinitary thêm một lần.
- **Đặt lại Infinitary** bắt đầu lại như vừa cài đặt.
  Ứng dụng hỏi trước, kèm **Giữ lại mọi thứ** để quay lại, rồi máy tính của bạn xác nhận đó là bạn.
  Thao tác này xóa mọi thứ Infinitary giữ trên máy tính bạn đang dùng, trong khi các dự án trong thư mục riêng của bạn vẫn giữ nguyên mọi tệp và commit.
- **Thoát** đóng màn hình, và màn hình sẽ hiện lại vào lần tới Infinitary khởi chạy.

Các màn hình Infinitary hiển thị khi không thể mở công việc đã lưu của bạn cũng đề nghị **Đặt lại Infinitary**.
Xem [Đặt lại Infinitary](/vi/update-and-remove/#reset-infinitary) để biết việc đặt lại xóa những gì.

### Đặt lại từ cửa sổ dòng lệnh {#reset-from-a-terminal}

Khi không có cửa sổ nào mở được, hãy thoát Infinitary và chạy lệnh này trong một cửa sổ dòng lệnh:

```sh
infinitary reset
```

Trên Mac, hãy gõ `/Applications/Infinitary.app/Contents/MacOS/Infinitary` thay cho `infinitary`, và với AppImage, hãy gõ đường dẫn của tệp.
Máy tính của bạn xác nhận đó là bạn, và lệnh trả lời “Đã đặt lại Infinitary. Ứng dụng sẽ mở ở màn hình chào mừng vào lần tới.”
Trong khi Infinitary đang mở trên máy tính đó, hoặc khi bạn không xác nhận, lệnh sẽ cho biết chưa có gì bị đặt lại.

## macOS hỏi về tệp hoặc thư mục {#macos-asks-about-files-or-folders}

macOS có thể hỏi ngay trên màn hình của một máy Mac rằng Infinitary có được mở dữ liệu của ứng dụng khác, hoặc một thư mục như Tài liệu, hay không.
Việc này xảy ra khi một chương trình do thủy thủ chạy chạm tới các tệp mà macOS bảo vệ.
Công việc của Infinitary hiếm khi cần dữ liệu của ứng dụng khác, nên với câu hỏi đó, **Không cho phép** thường không sao.

Chương trình chờ cho đến khi có người tại máy Mac đó trả lời.
Nếu không có ai dùng máy Mac đó, Infinitary kết thúc chương trình sau hai phút hoặc lâu hơn một chút và cho thủy thủ biết lý do để làm theo cách khác.
Thủy thủ chỉ hỏi bạn trên thẻ khi công việc cần thư mục đó.
Tác vụ của nó ghi “Đang chờ macOS”, kèm tên máy Mac, chương trình và thứ nó muốn đọc.
Trong thẻ **Thông tin** của tác vụ, **Dừng lệnh** kết thúc chương trình đó và không cho phép gì cả.
Trên một máy Mac khác, **Mở Chia sẻ màn hình** mở màn hình của máy Mac đó để bạn trả lời, nếu máy đó cho phép Chia sẻ màn hình.
Cài đặt → **Thiết bị** nêu tên từng máy Mac có câu hỏi vẫn đang chờ trả lời.

Infinitary chỉ thấy những câu hỏi này trên tài khoản quản trị viên.

## Thiếu Claude Code {#claude-code-is-missing}

Để dùng gói đăng ký Claude, trước hết hãy cài Claude Code trên máy tính đó.
Nếu chưa có, Infinitary sẽ báo “Claude Code chưa được cài trên máy tính này. Hãy cài đặt để dùng Claude tại đây.”
Nếu bản của bạn quá cũ, ứng dụng nêu phiên bản cần có và bảo bạn chạy `claude update`.
Trên máy tính khác, Claude Code tự đăng nhập tại máy đó: hãy đăng nhập vào Claude Code tại đó một lần, và Infinitary sẽ dùng thông tin đăng nhập đó.

## Vẫn chưa giải quyết được {#still-stuck}

Xem [Nhận trợ giúp](/vi/get-help/).
Hãy cho biết bạn đã làm gì, bạn mong đợi điều gì, và điều gì đã xảy ra thay vào đó.
