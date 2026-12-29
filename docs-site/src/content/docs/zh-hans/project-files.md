---
title: 项目文件
description: 把仓库的自动化、操作手册、面板和部分设置放在代码旁边的 .infinitary 文件夹里，让参与这个仓库的每个人共用它们。
---

仓库可以把自己的部分设置、自动化、操作手册和面板放在代码旁边，放在顶层的 `.infinitary` 文件夹里。
把这个仓库添加到 Infinitary 的每个人都会共用这些设置、自动化、操作手册和面板，对它们的更改也像其他更改一样经过审查和合并。
Infinitary 只从仓库的默认分支读取这个文件夹，所以在其他分支上的修改，或尚未提交的修改，都不会改变任何东西。
文件可以描述一项设置、一个自动化、一本操作手册或一个面板，但永远不会替你批准任何事：新的自动化、操作手册或面板会等你把它打开。

## 文件夹 {#the-folder}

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

- `settings.json` 设置仓库自己的设置。
- 每个自动化是 `rules` 里的一对文件：一个写着名称和运行时间的 `.json` 文件，一个写着提示的 `.md` 文件。
- `runbooks` 里的每个文件夹是项目的一本操作手册。
- `panels` 里的每个文件夹是项目的一个面板。

Infinitary 不读取文件夹里的其他文件，并会在项目页面上列出它在那里找到的其他文件。
每个文件都是可选的，`runbooks` 和 `panels` 之外的每个文件最多容纳 64 KB 文本。

## 设置 {#settings}

`settings.json` 可以设置“**设置 → 项目**”中项目页面上的四项设置。
每一项都是可选的：

```json
{
  "$schema": "https://docs.getinfinitary.com/schemas/project-settings.schema.json",
  "scope": "The website and its blog.",
  "rigor": "reviewed",
  "requireChecks": true,
  "workingBranch": "staging"
}
```

- `scope` 是项目的“**范围**”：哪些工作属于它，供你的大副阅读，最多 4,000 个字符。
- `rigor` 是它的“**把关**”：`quick`、`standard` 或 `reviewed`，分别对应“**快速**”、“**默认**”或“**谨慎**”。
  项目里的新任务以这个把关级别开始。
- `requireChecks` 是“**要求拉取请求检查**”。
  `false` 表示这个仓库不在拉取请求上运行检查，所以它的改动合并时不等待检查。
- `workingBranch` 是它的“**工作分支**”：新工作从这个分支开始，也进入这个分支。
  文件本身仍从默认分支读取。

文件指定的设置会显示在项目页面上，附带它来自的文件和版本，并且只能在文件中更改。
文件未指定的设置仍可在设置中由你更改；从文件中删除某项设置，会恢复设置中保存的值。
在包含多个仓库的项目中，每个仓库的文件只设置它自己的设置。

## 自动化 {#automations}

每个自动化是两个同名文件，这个名字就是它的键：由小写字母和数字组成、用连字符连接的词，例如 `weekly-tidy`，最多 64 个字符。

`rules/weekly-tidy.json` 给出它的名称（最多 80 个字符）和运行时间：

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

`rules/weekly-tidy.md` 是它的提示，与你的大副收到的完全一样：

```md
List the tasks in this project that waited over a week.
Say which ones to drop.
```

`when` 取四种类型之一，与“**设置**”页提供的计划相同，但不含“**当某事发生时**”：

| 类型 | 字段 | 示例 |
| --- | --- | --- |
| `every` | `minutes`，至少 15 | `{ "kind": "every", "minutes": 60 }` |
| `daily` | `times`，以及可选的 `timeZone` | `{ "kind": "daily", "times": ["09:00", "17:30"] }` |
| `weekly` | `days`、`times`，以及可选的 `timeZone` | `{ "kind": "weekly", "days": ["monday", "thursday"], "times": ["08:00"] }` |
| `once` | `at`，带时区偏移的日期和时间 | `{ "kind": "once", "at": "2027-03-01T09:00:00+01:00" }` |

- 时间采用 24 小时制，例如 `"17:30"`，同一天的两个时间至少相隔 15 分钟。
- 星期用英文小写书写，从 `"sunday"` 到 `"saturday"`。
- `timeZone` 是一个名称，例如 `"America/New_York"`。
  没有时区时，每天或每周的自动化按你的大副所在的电脑的时区运行。

Infinitary 会在“**设置 → 自动化**”中列出每个自动化，并注明它来自的文件和版本。
新的自动化以草稿开始，只有你打开后才会运行，与其他自动化一样（请参阅[打开它](/zh-hans/automation/#turn-it-on)）。
“**设置**”页会显示它的名称、时间和提示，但不能编辑它们：请改为修改它的文件。
你仍然可以暂停和恢复它。
要删除它，请从默认分支上删除这两个文件。

## 操作手册 {#runbooks}

`runbooks` 里的每个文件夹，例如 `runbooks/release/`，都是这个仓库所在项目的一本操作手册。
它的写法和你自己制作的任何操作手册一样（请参阅[自己制作](/zh-hans/runbooks/#make-your-own)）：一个 `runbook.json`，其 `id` 是文件夹的名称，以及它列出的文件。
一个操作手册文件夹最多容纳 400 个文件和 8 MB。
一个仓库最多带入 20 份操作手册。

来自仓库的操作手册只指导它自己的项目，所以它的 `runbook.json` 不能指定 `wakes`、`offers`、`startsOff`、`projects` 或 `naming`。
它可以在 `replaces` 中指定一本内置操作手册：你的这本开启时，那本内置操作手册不会指导这个项目里的任何人，但仍会指导你的其他项目。
它指定的面板会在这本操作手册开启时显示在这个项目中，它的卡片会写明每个面板读取什么、做什么。

新的操作手册到来时是关闭的，不会指导任何人。
在“**设置 → 操作手册**”的“**来自你的项目**”下开启它，然后在卡片上选择“**添加**”；卡片会写明仓库、版本、它能访问什么，以及它会关闭哪本内置操作手册。
Infinitary 会保存那个版本的副本，只有这个副本会指导别人：你的大副，以及这个项目中任务的船员。

## 面板 {#panels}

`panels` 里的每个文件夹，例如 `panels/deploys/`，都是这个仓库所在项目的一个面板。
它和任何添加的面板一样，包含一个 `manifest.json` 和一个 `panel.tsx`，但没有 `name` 或 `version`，因为仓库就是它的制作者，每次提交就是一个版本。
面板文件夹不能包含 `server.ts`：来自项目的面板不会在 Infinitary 中运行自己的代码，这样的文件夹会在项目页面上列出。
一个仓库最多带入 20 个面板，文件夹名称是用连字符连接的小写单词。

新的面板到来时是关闭的，不会在任何地方显示。
在“**设置 → 面板**”的“**来自你的项目**”下开启它，然后在卡片上选择“**添加**”；卡片会写明仓库、版本，以及面板读取什么、访问哪些服务、是否移动任务、更改哪些设置。
Infinitary 会保存那个版本的副本，只在这个项目中显示它，并保留你同意过的内容。
它如何显示，请参阅[来自你的项目的面板](/zh-hans/panels/#panels-from-your-projects)。

## 更改何时生效 {#when-a-change-takes-effect}

- Infinitary 合并的更改在进入默认分支后生效，无论是你点击了它的合并卡片，还是按项目设置或指引自动合并。
  如果它从你的工作分支以一个压缩提交进入默认分支，则改为等待“**应用**”。
  如果项目的托管服务合并了在批准合并之后推送的内容，它也会等待“**应用**”。
- 其他更改都会等待，例如由别人在 Infinitary 之外合并的，或直接推送到默认分支的更改。
  项目页面或自动化页面会显示“**之前**”、“**之后**”和“**应用**”，并保留你批准过的内容，直到你选择“**应用**”。
- 当你添加一个文件夹里已经设置了内容的仓库时，它的设置会等待“**应用**”，它的自动化会以草稿形式到来，它的操作手册到来时是关闭的。
- 操作手册遵循同样的规则：等待你处理的更改会在“**设置 → 操作手册**”的“**来自你的项目**”下显示每个更改的文件，附带“**之前**”、“**之后**”和“**应用**”，你添加的版本会继续指导，直到你选择“**应用**”。
- 面板也遵循同样的规则，只要新版本读取和做的事不超出你同意过的范围。
  要求更多的版本永远不会因合并而生效：你添加的版本会继续显示，它的圆点会说明有更新的版本要求更多，在那里或在“**设置 → 面板**”中选择“**允许**”会再次显示卡片。
- 把仓库移到另一个项目，会在那里关闭它的操作手册和面板，直到你再次添加它们；移除仓库会立即停用它们，并删除它的面板保存的数据。

在你合并对这个文件夹的更改之前，它的合并卡片会说明合并会做什么，例如“合并后，此仓库的把关设为谨慎。”

## 留在设置中的内容 {#what-stays-in-settings}

文件永远不能打开自动化、批准工作，或扩大任何人可做的事。
标签、“**改动去向**”、“**合并前先询问**”、“**工作自动合并时显示便笺**”、“**决定卡片**”、费用上限、机密，项目运行所在的电脑，以及“**运行环境**”，都留在设置中。
指定了其中任何一项的文件不会被使用，项目页面会列出它试图设置的那一项。

## 文件有问题时 {#when-a-file-has-a-problem}

Infinitary 无法使用的文件，例如不是有效 JSON 的文件、指定了未知设置的文件、缺少配对文件的自动化文件、提示为空的文件，或运行频率高于每 15 分钟一次的文件，会在“**设置 → 项目**”的项目页面上列出，并附上 Infinitary 读取的版本。
你的大副也会用一张便笺告诉你，每个有问题的版本告诉一次。
问题只会挡住它自己的文件：自动化保留上次应用的版本，设置保留它们的版本，文件夹里的其他内容照常生效。

## 边写边检查文件 {#check-a-file-as-you-write-it}

能理解 JSON Schema 的编辑器（例如 Visual Studio Code）会在文件通过 `$schema` 指定其架构时检查文件，并提示它的字段：

- `https://docs.getinfinitary.com/schemas/project-settings.schema.json` 用于 `settings.json`
- `https://docs.getinfinitary.com/schemas/project-rule.schema.json` 用于每个自动化的 `.json` 文件
- `https://docs.getinfinitary.com/schemas/project-runbook.schema.json` 用于每本操作手册的 `runbook.json`

## 下一步 {#next}

- [项目](/zh-hans/projects/)：添加项目，并选择它的改动如何合并。
- [自动化](/zh-hans/automation/)：按计划运行一条提示。
