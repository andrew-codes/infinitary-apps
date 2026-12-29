---
title: Khi CI của bạn chỉ nhận ít lần chạy cùng lúc
description: Giới hạn các lần chạy kiểm tra của một dự án ở mức các runner của nó chịu được, ngay trong các tệp CI của dự án, và cách Infinitary đọc một lần chạy đang chờ trong hàng đợi đó.
---

Mỗi thủy thủ đẩy một nhánh lên, và mỗi lô thay đổi bạn đã duyệt, đều bắt đầu một lần chạy các kiểm tra của dự án.
Khi CI của bạn có ít runner, các lần chạy đó có thể dồn lại và làm chậm nhau.
Infinitary không đặt giới hạn riêng: giới hạn nằm trong các tệp CI của dự án, nơi CI áp dụng nó cho mọi người, kể cả con người.
Trang này đưa ra các dòng cho GitHub Actions, GitLab CI và Bitbucket Pipelines.

## Cách Infinitary đọc một lần chạy đang chờ {#how-infinitary-reads-a-waiting-run}

Một lần chạy mà CI giữ lại cho đến khi một lần chạy khác kết thúc được đọc là đang chờ trong hàng đợi CI, không phải đang chạy.
Dòng kiểm tra của tác vụ, phần Các kiểm tra của thẻ gộp, bảng Lô và những gì thủy thủ đoàn đọc đều nói như vậy, kèm thời gian đã chờ, chẳng hạn “đang chờ trong hàng đợi CI 40 phút”.
Thay đổi của một thủy thủ được theo dõi trong hai giờ khi các kiểm tra của nó chạy.
Thời gian lần chạy của nó chờ trong lúc một lần chạy khác của cùng dự án đang chạy không tính vào hai giờ đó, nên hàng đợi dài không làm việc theo dõi kết thúc trước khi lần chạy bắt đầu.
Khi không có gì khác của dự án đang chạy, thời gian chờ được tính như thường: một lần chạy không máy nào nhận vẫn kết thúc việc theo dõi sau hai giờ, và thủy thủ được báo rằng nó chưa từng bắt đầu.
Mọi lần theo dõi đều kết thúc 24 giờ sau khi bắt đầu, dù lần chạy của nó chờ bao lâu.
Khi một lần theo dõi kết thúc trước khi các kiểm tra xong, thủy thủ được báo lần chạy đã chờ trong hàng đợi bao lâu, tách riêng với thời gian nó đã chạy.
Các lô không thay đổi: chúng được tạo, chạy và gộp như trước, và lần chạy của một lô chờ đến lượt trong cùng hàng đợi.

## GitHub Actions {#github-actions}

Thêm một khối `concurrency` vào workflow chạy các kiểm tra của bạn.
Nhóm thứ nhất dừng một phiên bản đã bị thay thế của cùng nhánh: khi một thủy thủ đẩy lên lần nữa, lần chạy ở phiên bản cũ hơn bị hủy.
Nhóm thứ hai, đặt trên job, cho mỗi lúc một lần chạy nặng đi qua và giữ các lần khác chờ theo thứ tự.
Các lô dùng những nhánh có tên bắt đầu bằng `infinitary-batch/`, nên một lô có chỗ riêng và không bao giờ chờ sau lần chạy của một tác vụ.

```yaml
concurrency:
  # stop a replaced version of the same branch
  group: ci-${{ github.workflow }}-${{ github.event_name }}-${{ github.head_ref || github.ref }}
  cancel-in-progress: ${{ github.ref != 'refs/heads/main' }}
jobs:
  test:
    concurrency:
      # one heavy run at a time; the batch in its own place
      group: heavy-${{ startsWith(github.head_ref || github.ref_name, 'infinitary-batch/') && 'batch' || 'other' }}
      queue: max
```

Viết tên nhánh mặc định của bạn thay cho `main`, để một lần chạy trên nhánh đó không bao giờ bị hủy.
Với `queue: max`, tối đa 100 lần chạy chờ trong một nhóm và bắt đầu theo thứ tự đến.
Để chạy từng lần một mà không giữ chỗ cho các lô, hãy đặt cho nhóm của job một tên cố định, chẳng hạn `heavy`.
Một lần chạy bị hủy sẽ rời hàng đợi, và lần tiếp theo bắt đầu.
Các dòng này đã được chạy đúng như viết trên một kho lưu trữ thử nghiệm: các lần chạy trong một nhóm đã chờ rồi bắt đầu theo thứ tự, lần chạy của một lô bắt đầu ngay, và một lần đẩy lên mới hơn đã hủy phiên bản cũ hơn.

### Giữ queue: max trên một nhóm dùng chung {#keep-queue-max-on-a-shared-group}

Không có `queue: max`, GitHub chỉ giữ một lần chạy đang chờ trong một nhóm: lần chạy đang chờ mới hơn sẽ hủy lần cũ hơn.
Infinitary đọc một kiểm tra bị hủy là thất bại, nên lần chạy của một lô bị hủy theo cách này khiến lô đó bị tạm giữ cho đến khi được chạy lại.

## GitLab CI {#gitlab-ci}

Đánh dấu các job là có thể ngắt và để một commit mới hủy chúng, để phiên bản đã bị thay thế dừng lại.
Một `resource_group` cho mỗi lúc chỉ một job của nhóm chạy, còn các job khác chờ.
Một quy tắc trong workflow cho các lô một nhóm riêng.

```yaml
workflow:
  auto_cancel:
    on_new_commit: interruptible
  rules:
    - if: $CI_COMMIT_BRANCH =~ /^infinitary-batch\//
      variables:
        RUN_PLACE: batch
    - when: always
      variables:
        RUN_PLACE: other
default:
  interruptible: true
test:
  resource_group: heavy-$RUN_PLACE
```

Một job đang chờ nhóm của nó được đọc là đang chờ trong hàng đợi CI, cũng như một pipeline vừa được tạo hoặc đang chờ xử lý.
Để bắt đầu các job đang chờ theo thứ tự đến, hãy đặt chế độ xử lý của resource group thành cũ nhất trước qua API của GitLab.
Các dòng này theo tài liệu của GitLab và chưa được chạy trên một dự án thử nghiệm.

## Bitbucket Pipelines {#bitbucket-pipelines}

Một `concurrency-group` trên một step cho mỗi lúc chỉ một step của nhóm chạy trên toàn kho lưu trữ, còn các step khác chờ.
Hãy cho các step trên nhánh `infinitary-batch/` một nhóm riêng.

```yaml
pipelines:
  default:
    - step:
        name: Test
        concurrency-group: heavy-other
        script:
          - ./run-tests
  branches:
    "infinitary-batch/**":
      - step:
          name: Test
          concurrency-group: heavy-batch
          script:
            - ./run-tests
```

Một pipeline có các step chưa bắt đầu được đọc là đang chờ trong hàng đợi CI.
Các tệp của Bitbucket không có thiết lập nào dừng phiên bản đã bị thay thế của một nhánh, nên pipeline của phiên bản cũ hơn giữ chỗ cho đến khi nó kết thúc hoặc có người dừng nó.
Các dòng này theo tài liệu của Bitbucket và chưa được chạy trên một kho lưu trữ thử nghiệm.

## Nhờ thuyền phó {#ask-the-first-mate}

Thuyền phó có thể thêm các dòng này giúp bạn: hãy nhờ thuyền phó giới hạn các lần chạy kiểm tra của dự án ở mức mỗi lúc một lần, hoặc ở mức các runner của bạn chịu được, và thuyền phó sẽ sửa tệp CI thành một thay đổi để bạn xem xét và gộp.
Những đánh giá về các lần chạy mà thủy thủ tự bắt đầu, chẳng hạn không chạy toàn bộ kiểm thử cho một thay đổi nhỏ, hãy viết vào `AGENTS.md` hoặc `CLAUDE.md` của dự án, tệp mà mọi thủy thủ đều đọc.
Các lô và những lần đẩy lên của chính ứng dụng không đọc các tệp đó; giới hạn trong tệp CI vẫn áp dụng cho chúng.

## Tiếp theo {#next}

- [Dự án](/vi/projects/): thêm một dự án và chọn cách gộp các thay đổi của nó.
- [Tệp của dự án](/vi/project-files/): giữ thiết lập của một dự án cạnh mã của nó.
