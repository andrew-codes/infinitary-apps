---
title: CI が一度に少しの実行しか受けられないとき
description: プロジェクト自身の CI ファイルで、プロジェクトのチェックの実行をランナーが受けられる数に抑える方法と、そのキューで待つ実行を Infinitary がどう読むかを説明します。
---

乗組員がブランチをプッシュするたびに、またあなたが承認した変更の一括プルリクエストのたびに、プロジェクトのチェックの実行が始まります。
CI のランナーが少ないと、こうした実行がたまり、互いを遅くすることがあります。
Infinitary は独自の上限を持ちません。上限はプロジェクトの CI ファイルにあり、CI が人も含めた全員に適用します。
このページでは、GitHub Actions、GitLab CI、Bitbucket Pipelines 用の行を紹介します。

## Infinitary が待機中の実行をどう読むか {#how-infinitary-reads-a-waiting-run}

別の実行が終わるまで CI が待たせている実行は、実行中ではなく、CI のキューで待機中として読まれます。
タスクのチェックの行、マージカードのチェック、一括プルリクエスト パネル、そして乗組員が読む内容のすべてが、「CI のキューで 40分 待機中」のように、待った時間とともにそう伝えます。
乗組員の変更は、チェックの実行中に2時間見守られます。
同じプロジェクトの別の実行が動いている間にその実行が待った時間は、この2時間に数えられないため、キューが長くても実行が始まる前に見守りが終わることはありません。
プロジェクトのほかの実行が何も動いていないときは、待ち時間はいつもどおり数えられます。
どのマシンにも拾われない実行でも2時間で見守りは終わり、乗組員には一度も始まらなかったと伝えられます。
見守りはどれも、その実行がどれだけ待っても、始まってから24時間で終わります。
チェックが終わる前に見守りが終わったときは、実行がキューで待った時間が、実行していた時間とは別に乗組員に伝えられます。
一括プルリクエストは変わりません。これまでどおりまとめられ、実行され、マージされ、一括プルリクエストの実行は同じキューで順番を待ちます。

## GitHub Actions {#github-actions}

チェックを実行するワークフローに `concurrency` ブロックを追加します。
1つ目のグループは、同じブランチの置き換えられたバージョンを止めます。乗組員がもう一度プッシュすると、古いバージョンの実行はキャンセルされます。
2つ目のグループはジョブに付け、重い実行を一度に1つだけ通し、ほかは順番に待たせます。
一括プルリクエストは名前が `infinitary-batch/` で始まるブランチを使うため、一括プルリクエストには専用の枠ができ、タスクの実行の後ろで待つことはありません。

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

`main` の代わりにデフォルトブランチの名前を書くと、そのブランチでの実行がキャンセルされることはありません。
`queue: max` を使うと、1つのグループで最大100件の実行が待ち、届いた順に始まります。
一括プルリクエスト用の枠を設けずに一度に1つだけ実行するには、ジョブのグループに `heavy` のような固定の名前を付けます。
キャンセルされた実行はキューを離れ、次の実行が始まります。
これらの行は、テスト用のリポジトリで書いたとおりに実行しました。グループ内の実行は待ってから順に始まり、一括プルリクエストの実行はすぐに始まり、新しいプッシュが古いバージョンをキャンセルしました。

### 共有のグループでは queue: max を残す {#keep-queue-max-on-a-shared-group}

`queue: max` がないと、GitHub はグループ内で待つ実行を1つしか残しません。新しく待ち始めた実行が古いほうをキャンセルします。
Infinitary はキャンセルされたチェックを失敗として読むため、こうしてキャンセルされた一括プルリクエストの実行は、もう一度実行されるまでその一括プルリクエストを保留にします。

## GitLab CI {#gitlab-ci}

ジョブを中断可能にし、新しいコミットでキャンセルされるようにすると、置き換えられたバージョンが止まります。
`resource_group` を使うと、グループのジョブが一度に1つだけ実行され、ほかは待ちます。
ワークフローのルールで、一括プルリクエストに専用のグループを与えます。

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

グループを待っているジョブは、作成済みまたは保留中のパイプラインと同じく、CI のキューで待機中として読まれます。
待っているジョブを届いた順に始めるには、GitLab の API でリソースグループの処理モードを古い順にします。
これらの行は GitLab のドキュメントに沿ったもので、テスト用のプロジェクトではまだ実行していません。

## Bitbucket Pipelines {#bitbucket-pipelines}

ステップに `concurrency-group` を付けると、リポジトリ全体でグループのステップが一度に1つだけ実行され、ほかは待ちます。
`infinitary-batch/` ブランチのステップには、専用のグループを付けます。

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

ステップがまだ始まっていないパイプラインは、CI のキューで待機中として読まれます。
Bitbucket のファイルには、ブランチの置き換えられたバージョンを止める設定がないため、古いバージョンのパイプラインは、終わるか誰かが止めるまで順番を保ちます。
これらの行は Bitbucket のドキュメントに沿ったもので、テスト用のリポジトリではまだ実行していません。

## 一等航海士に頼む {#ask-the-first-mate}

一等航海士がこれらの行を追加できます。プロジェクトのチェックの実行を一度に1つ、またはランナーが受けられる数までに抑えるよう頼むと、あなたがレビューしてマージする変更として CI ファイルを編集します。
乗組員が自分で始める実行についての判断、たとえば小さな変更でテストをすべて実行しないことは、すべての乗組員が読むプロジェクトの `AGENTS.md` か `CLAUDE.md` に書きます。
一括プルリクエストとアプリ自身のプッシュはこれらのファイルを読みませんが、CI ファイルの上限はそれらにも適用されます。

## 次へ {#next}

- [プロジェクト](/ja/projects/)：プロジェクトを追加し、変更のマージ方法を選びます。
- [プロジェクトのファイル](/ja/project-files/)：プロジェクトの設定をコードのそばに置きます。
