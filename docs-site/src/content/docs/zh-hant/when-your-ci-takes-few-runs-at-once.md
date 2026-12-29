---
title: 當你的 CI 一次只能承受少量執行時
description: 在專案自己的 CI 檔案中，把專案的檢查執行限制在它的執行器能承受的數量，以及 Infinitary 如何看待在那個佇列中等待的執行。
---

每位船員推送一個分支，以及你核准的每個批次，都會啟動一次專案檢查的執行。
當你的 CI 只有少量執行器時，這些執行可能會堆積起來，互相拖慢。
Infinitary 自己不設限制：限制寫在專案的 CI 檔案中，由你的 CI 套用到所有人身上，人也包括在內。
本頁提供 GitHub Actions、GitLab CI 與 Bitbucket Pipelines 的設定行。

## Infinitary 如何看待等待中的執行 {#how-infinitary-reads-a-waiting-run}

被你的 CI 扣住、要等另一次執行結束的執行，會顯示為在 CI 佇列中等待，而不是執行中。
任務的檢查那一行、合併卡片的「檢查」、批次面板以及船員讀到的內容都會這樣說明，並附上已等待的時間，例如「已在 CI 佇列中等待 40 分鐘」。
船員的變更在檢查執行期間會被關注兩個小時。
同一專案的另一次執行正在進行時，它的執行所等待的時間不計入這兩個小時，因此長佇列不會在執行開始前就結束關注。
當專案沒有其他執行在進行時，等待照常計時：一次始終沒有機器接手的執行，仍會在兩個小時後結束關注，船員會得知它從未開始。
每次關注都會在開始 24 小時後結束，無論它的執行等了多久。
如果關注在檢查完成前結束，船員會分別得知它的執行在佇列中等了多久、執行了多久。
批次沒有改變：它們照常組成、執行與合併，批次的執行也在同一個佇列中排隊等候。

## GitHub Actions {#github-actions}

在執行檢查的工作流程中加入一個 `concurrency` 區塊。
第一個群組會停止同一分支被取代的版本：船員再次推送時，舊版本上的執行會被取消。
第二個群組設在 job 上，一次只放行一個繁重的執行，讓其他執行依序等待。
批次使用名稱以 `infinitary-batch/` 開頭的分支，因此批次有自己的位置，永遠不會排在任務的執行後面。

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

把你的預設分支名稱寫在 `main` 的位置，這樣它上面的執行永遠不會被取消。
使用 `queue: max` 時，一個群組中最多有 100 次執行等待，並依到達順序開始。
如果要一次只執行一個，且不為批次保留位置，就給 job 的群組一個固定名稱，例如 `heavy`。
被取消的執行會離開佇列，下一次執行隨即開始。
這些設定行已在一個測試存放庫中原樣執行過：群組中的執行先等待再依序開始，批次的執行立即開始，較新的推送取消了舊版本。

### 在共用群組上保留 queue: max {#keep-queue-max-on-a-shared-group}

沒有 `queue: max` 時，GitHub 在一個群組中只保留一次等待中的執行：較新的等待執行會取消較舊的那一個。
Infinitary 把被取消的檢查視為未通過，因此以這種方式被取消的批次執行會讓該批次暫緩，直到它再次執行。

## GitLab CI {#gitlab-ci}

把 job 標記為可中斷，並讓新的提交取消它們，這樣被取代的版本就會停止。
`resource_group` 讓群組中的 job 一次只執行一個，其他的則等待。
工作流程上的一條規則讓批次擁有自己的群組。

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

等待其群組的 job 會顯示為在 CI 佇列中等待，已建立或待處理的管線也是如此。
要讓等待中的 job 依到達順序開始，請透過 GitLab 的 API 把資源群組的處理模式設為最舊優先。
這些設定行依照 GitLab 的文件撰寫，尚未在測試專案中執行過。

## Bitbucket Pipelines {#bitbucket-pipelines}

在 step 上設定 `concurrency-group`，可以讓群組中的 step 在整個存放庫中一次只執行一個，其他的則等待。
給 `infinitary-batch/` 分支上的 step 一個專屬群組。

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

step 尚未開始的管線會顯示為在 CI 佇列中等待。
Bitbucket 的檔案中沒有能停止分支被取代版本的設定項，因此舊版本的管線會一直占著位置，直到它結束或有人停止它。
這些設定行依照 Bitbucket 的文件撰寫，尚未在測試存放庫中執行過。

## 請大副來做 {#ask-the-first-mate}

大副可以替你加上這些設定行：請它把專案的檢查執行限制為一次一個，或限制在你的執行器能承受的數量，它會把對 CI 檔案的修改當作一項變更交給你審查並合併。
對於船員自己啟動的執行的判斷，例如小變更不必執行全部測試，請寫進專案的 `AGENTS.md` 或 `CLAUDE.md`，每位船員都會讀這些檔案。
批次和 App 自己的推送不讀這些檔案；CI 檔案中的限制同樣涵蓋它們。

## 接下來 {#next}

- [專案](/zh-hant/projects/)：加入專案並選擇它的變更如何合併。
- [專案檔案](/zh-hant/project-files/)：把專案的設定放在它的程式碼旁邊。
