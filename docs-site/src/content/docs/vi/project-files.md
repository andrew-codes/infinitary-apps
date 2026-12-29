---
title: Tệp của dự án
description: Giữ các tự động hóa, quy trình, bảng và một số cài đặt của một kho lưu trữ ngay bên cạnh mã của nó, trong thư mục .infinitary, để mọi người làm việc trên đó cùng dùng chung.
---

Một kho lưu trữ có thể giữ một số cài đặt của riêng nó, các tự động hóa, các quy trình và các bảng của nó bên cạnh mã, trong thư mục `.infinitary` ở cấp trên cùng.
Mọi người thêm kho lưu trữ đó vào Infinitary sẽ dùng chung các cài đặt, tự động hóa, quy trình và bảng này, và một thay đổi đối với chúng được xem xét và gộp như mọi thay đổi khác.
Infinitary chỉ đọc thư mục này từ nhánh mặc định của kho lưu trữ, nên một chỉnh sửa trên nhánh khác, hoặc một chỉnh sửa chưa được commit, không thay đổi gì.
Một tệp có thể mô tả một cài đặt, một tự động hóa, một quy trình hoặc một bảng, nhưng không bao giờ duyệt điều gì thay bạn: một tự động hóa, quy trình hoặc bảng mới chờ bạn bật nó.

## Thư mục {#the-folder}

```
.infinitary/
  settings.json
  rules/
    weekly-tidy.json
    weekly-tidy.md
  runbooks/
    release/
      runbook.json
      firstmate.md
  panels/
    deploys/
      manifest.json
      panel.tsx
```

- `settings.json` đặt các cài đặt của riêng kho lưu trữ.
- Mỗi tự động hóa là một cặp tệp trong `rules`: một tệp `.json` chứa tên và thời điểm chạy, và một tệp `.md` chứa yêu cầu của nó.
- Mỗi thư mục trong `runbooks` là một quy trình của dự án.
- Mỗi thư mục trong `panels` là một bảng của dự án.

Infinitary không đọc tệp nào khác trong thư mục, và nêu tên mọi tệp khác mà nó tìm thấy ở đó trên trang của dự án.
Tệp nào cũng không bắt buộc, và mỗi tệp nằm ngoài `runbooks` và `panels` chứa tối đa 64 KB văn bản.

## Cài đặt {#settings}

`settings.json` có thể đặt bốn cài đặt trên trang của một dự án trong **Cài đặt → Dự án**.
Mỗi cài đặt đều không bắt buộc:

```json
{
  "$schema": "https://docs.getinfinitary.com/schemas/project-settings.schema.json",
  "scope": "The website and its blog.",
  "rigor": "reviewed",
  "requireChecks": true,
  "workingBranch": "staging"
}
```

- `scope` là **Phạm vi** của dự án: công việc nào thuộc về nó, như thuyền phó của bạn đọc, tối đa 4.000 ký tự.
- `rigor` là **Độ kỹ lưỡng** của nó: `quick`, `standard` hoặc `reviewed`, tương ứng với **Nhanh**, **Mặc định** hoặc **Cẩn thận**.
  Các tác vụ mới trong dự án bắt đầu ở độ kỹ lưỡng này.
- `requireChecks` là **Yêu cầu các kiểm tra pull request**.
  `false` cho biết kho lưu trữ không chạy kiểm tra nào trên các pull request của nó, nên các thay đổi của nó được gộp mà không chờ kiểm tra.
- `workingBranch` là **Nhánh làm việc** của nó: nhánh mà công việc mới bắt đầu từ đó và đi vào đó.
  Bản thân tệp vẫn được đọc từ nhánh mặc định.

Một cài đặt mà tệp nêu ra sẽ hiển thị trên trang của dự án cùng với tệp và phiên bản mà nó lấy từ đó, và chỉ thay đổi được trong tệp.
Một cài đặt mà tệp bỏ qua vẫn do bạn thay đổi trong Cài đặt, và việc gỡ một cài đặt khỏi tệp sẽ đưa lại giá trị mà Cài đặt đã giữ.
Trong một dự án gồm nhiều kho lưu trữ, tệp của mỗi kho lưu trữ chỉ đặt các cài đặt của riêng nó.

## Tự động hóa {#automations}

Mỗi tự động hóa là hai tệp cùng tên, là khóa của nó: các từ gồm chữ thường và số, nối với nhau bằng dấu gạch nối, chẳng hạn `weekly-tidy`, tối đa 64 ký tự.

`rules/weekly-tidy.json` cho biết tên của nó, tối đa 80 ký tự, và thời điểm nó chạy:

```json
{
  "$schema": "https://docs.getinfinitary.com/schemas/project-rule.schema.json",
  "name": "Weekly tidy",
  "when": {
    "kind": "weekly",
    "days": ["monday"],
    "times": ["09:00"],
    "timeZone": "Europe/Berlin"
  }
}
```

`rules/weekly-tidy.md` là yêu cầu của nó, đúng như thuyền phó của bạn nhận được:

```md
List the tasks in this project that waited over a week.
Say which ones to drop.
```

`when` nhận một trong bốn loại, cũng là các lịch mà **Thiết lập** cung cấp, trừ **Khi có sự kiện xảy ra**:

| Loại | Trường | Ví dụ |
| --- | --- | --- |
| `every` | `minutes`, ít nhất 15 | `{ "kind": "every", "minutes": 60 }` |
| `daily` | `times`, và `timeZone` không bắt buộc | `{ "kind": "daily", "times": ["09:00", "17:30"] }` |
| `weekly` | `days`, `times`, và `timeZone` không bắt buộc | `{ "kind": "weekly", "days": ["monday", "thursday"], "times": ["08:00"] }` |
| `once` | `at`, một ngày giờ kèm độ lệch múi giờ | `{ "kind": "once", "at": "2027-03-01T09:00:00+01:00" }` |

- Giờ được viết theo đồng hồ 24 giờ, chẳng hạn `"17:30"`, và hai giờ trong cùng một ngày cách nhau ít nhất 15 phút.
- Các ngày được viết bằng tiếng Anh, chữ thường, từ `"sunday"` đến `"saturday"`.
- `timeZone` là một tên như `"America/New_York"`.
  Nếu không có, một tự động hóa hằng ngày hoặc hằng tuần chạy theo múi giờ của máy tính nơi thuyền phó của bạn hoạt động.

Infinitary liệt kê mỗi tự động hóa trong **Cài đặt → Tự động hóa** cùng với tệp và phiên bản mà nó lấy từ đó.
Một tự động hóa mới bắt đầu dưới dạng bản nháp và chỉ chạy khi bạn bật nó, như mọi tự động hóa khác (xem [Bật tự động hóa](/vi/automation/#turn-it-on)).
**Thiết lập** hiện tên, thời điểm và yêu cầu của nó nhưng không chỉnh sửa chúng: hãy thay đổi các tệp của nó.
Bạn vẫn có thể tạm dừng và tiếp tục nó.
Để xóa nó, hãy gỡ cả hai tệp khỏi nhánh mặc định.

## Quy trình {#runbooks}

Mỗi thư mục trong `runbooks`, chẳng hạn `runbooks/release/`, là một quy trình cho dự án chứa kho lưu trữ đó.
Nó được viết như mọi quy trình bạn tự tạo (xem [Tự tạo quy trình](/vi/runbooks/#make-your-own)): một tệp `runbook.json` có `id` là tên của thư mục, cùng các tệp mà nó nêu tên.
Một thư mục quy trình chứa tối đa 400 tệp và 8 MB.
Một kho lưu trữ mang đến tối đa 20 quy trình.

Một quy trình từ kho lưu trữ chỉ hướng dẫn dự án của chính nó, nên `runbook.json` của nó không được nêu `wakes`, `offers`, `startsOff`, `projects` hoặc `naming`.
Nó có thể nêu một quy trình tích hợp sẵn trong `replaces`: khi quy trình của bạn đang bật, quy trình tích hợp sẵn đó không hướng dẫn ai trong dự án này, nhưng vẫn hướng dẫn các dự án khác của bạn.
Các bảng mà nó nêu tên hiển thị trong dự án này khi quy trình đang bật, và thẻ của nó nêu những gì mỗi bảng đọc và làm.

Một quy trình mới đến ở trạng thái tắt và không hướng dẫn ai.
Hãy bật nó trong **Cài đặt → Quy trình**, dưới **Từ các dự án của bạn**, rồi chọn **Thêm** trên thẻ nêu tên kho lưu trữ, phiên bản, những gì nó chạm tới và bất kỳ quy trình tích hợp sẵn nào nó tắt.
Infinitary giữ một bản sao của phiên bản đó, và chỉ bản sao này hướng dẫn: thuyền phó của bạn, và thủy thủ đoàn của các tác vụ trong dự án này.

## Bảng {#panels}

Mỗi thư mục trong `panels`, chẳng hạn `panels/deploys/`, là một bảng cho dự án chứa kho lưu trữ đó.
Nó chứa một tệp `manifest.json` và một tệp `panel.tsx`, như mọi bảng đã thêm, nhưng không có `name` hoặc `version`, vì kho lưu trữ là bên tạo ra nó và mỗi commit là một phiên bản.
Một thư mục bảng không được chứa `server.ts`: một bảng từ dự án không chạy mã riêng nào trong Infinitary, và thư mục đó được nêu tên trên trang của dự án.
Một kho lưu trữ mang đến tối đa 20 bảng, và tên của một thư mục là các từ viết thường nối với nhau bằng dấu gạch nối.

Một bảng mới đến ở trạng thái tắt và không hiển thị ở đâu cả.
Hãy bật nó trong **Cài đặt → Bảng**, dưới **Từ các dự án của bạn**, rồi chọn **Thêm** trên thẻ nêu tên kho lưu trữ, phiên bản, và những gì bảng đọc, những dịch vụ nó liên lạc tới, liệu nó có di chuyển tác vụ không và những cài đặt nào nó thay đổi.
Infinitary giữ một bản sao của phiên bản đó, chỉ hiển thị nó trong dự án này, và giữ những gì bạn đã đồng ý.
Xem [Bảng từ các dự án của bạn](/vi/panels/#panels-from-your-projects) để biết nó hiển thị thế nào.

## Khi nào một thay đổi có hiệu lực {#when-a-change-takes-effect}

- Một thay đổi do Infinitary gộp có hiệu lực khi nó đã ở trên nhánh mặc định, dù bạn nhấp vào thẻ gộp của nó hay nó tự được gộp theo cài đặt của dự án hoặc một chỉ dẫn cho phép.
  Nếu nó đến nhánh mặc định từ nhánh làm việc của bạn trong một commit gộp duy nhất, nó sẽ chờ **Áp dụng**.
  Nó cũng chờ **Áp dụng** nếu máy chủ dự án gộp một lần đẩy được thực hiện sau khi việc gộp đã được duyệt.
- Mọi thay đổi khác đều phải chờ, chẳng hạn một thay đổi do người khác gộp bên ngoài Infinitary, hoặc được đẩy thẳng lên nhánh mặc định.
  Trang của dự án, hoặc trang của tự động hóa, hiện **Trước**, **Sau** và **Áp dụng**, và giữ những gì bạn đã duyệt cho đến khi bạn chọn **Áp dụng**.
- Khi bạn thêm một kho lưu trữ mà thư mục của nó đã đặt sẵn điều gì đó, các cài đặt của nó chờ **Áp dụng**, các tự động hóa của nó đến dưới dạng bản nháp và các quy trình của nó đến ở trạng thái tắt.
- Một quy trình cũng theo cùng quy tắc này: một thay đổi đang chờ bạn hiện từng tệp đã thay đổi dưới **Từ các dự án của bạn** trong **Cài đặt → Quy trình**, với **Trước**, **Sau** và **Áp dụng**, và phiên bản bạn đã thêm tiếp tục hướng dẫn cho đến khi bạn chọn **Áp dụng**.
- Một bảng cũng theo cùng quy tắc này, miễn là phiên bản mới không đọc và làm gì nhiều hơn những gì bạn đã đồng ý.
  Một phiên bản đòi hỏi nhiều hơn không bao giờ có hiệu lực nhờ một lần gộp: phiên bản bạn đã thêm vẫn tiếp tục hiển thị, chấm của nó cho biết một phiên bản mới hơn đòi hỏi nhiều hơn, và **Cho phép** ở đó hoặc trong **Cài đặt → Bảng** sẽ hiện lại thẻ.
- Chuyển một kho lưu trữ sang một dự án khác sẽ tắt các quy trình và bảng của nó ở đó cho đến khi bạn thêm lại, và gỡ kho lưu trữ sẽ dừng chúng ngay lập tức và xóa dữ liệu đã lưu của các bảng của nó.

Trước khi bạn gộp một thay đổi đối với thư mục, thẻ gộp của nó cho biết việc gộp sẽ làm gì, chẳng hạn “Gộp sẽ đặt độ kỹ lưỡng của kho lưu trữ này thành Cẩn thận.”

## Những gì vẫn ở trong Cài đặt {#what-stays-in-settings}

Một tệp không bao giờ có thể bật một tự động hóa, duyệt công việc, hay mở rộng những gì bất kỳ ai được phép làm.
Nhãn, **Nơi chuyển các thay đổi**, **Hỏi trước khi gộp**, **Hiện ghi chú khi công việc tự động gộp**, **Thẻ quyết định**, giới hạn chi phí, các bí mật, máy tính mà một dự án chạy trên đó, và **Chạy trong** vẫn nằm trong Cài đặt.
Một tệp nêu một trong những thứ này sẽ không được dùng, và trang của dự án nêu tên cài đặt mà nó đã cố đặt.

## Khi một tệp có vấn đề {#when-a-file-has-a-problem}

Một tệp Infinitary không dùng được, chẳng hạn một tệp không phải JSON hợp lệ, nêu một cài đặt mà Infinitary không biết, có một tệp tự động hóa thiếu tệp đi cùng, có yêu cầu trống hoặc chạy thường xuyên hơn 15 phút một lần, sẽ được nêu tên trên trang của dự án trong **Cài đặt → Dự án**, cùng với phiên bản mà Infinitary đã đọc.
Thuyền phó của bạn cũng báo cho bạn trong một ghi chú, một lần cho mỗi phiên bản có vấn đề.
Một vấn đề chỉ giữ lại tệp của chính nó: một tự động hóa giữ phiên bản đã áp dụng gần nhất, các cài đặt giữ phiên bản của chúng, và mọi thứ khác trong thư mục vẫn được áp dụng.

## Kiểm tra một tệp khi bạn viết nó {#check-a-file-as-you-write-it}

Một trình soạn thảo hiểu JSON Schema, chẳng hạn Visual Studio Code, sẽ kiểm tra một tệp và gợi ý các trường của nó khi tệp nêu lược đồ của nó trong `$schema`:

- `https://docs.getinfinitary.com/schemas/project-settings.schema.json` cho `settings.json`
- `https://docs.getinfinitary.com/schemas/project-rule.schema.json` cho tệp `.json` của mỗi tự động hóa
- `https://docs.getinfinitary.com/schemas/project-runbook.schema.json` cho `runbook.json` của mỗi quy trình

## Tiếp theo {#next}

- [Dự án](/vi/projects/): thêm một dự án và chọn cách các thay đổi của nó được gộp.
- [Tự động hóa](/vi/automation/): chạy một yêu cầu theo lịch.
