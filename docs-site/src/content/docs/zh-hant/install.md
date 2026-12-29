---
title: 安裝
description: 下載 Mac、Linux 或 Windows 版的 Infinitary 穩定版，或在 App Store 取得 iPhone 和 iPad 版。
---

下載 [Mac](https://getinfinitary.com/downloads/#macos)、[Linux](https://getinfinitary.com/downloads/#linux) 或 [Windows](https://getinfinitary.com/downloads/#windows) 版的 Infinitary 穩定版。
如果你想驗證下載的檔案，請把它的 SHA-256 校驗碼和下載頁面上該檔案旁顯示的校驗碼比對。

## 在 Mac 上 {#on-a-mac}

依你的 Mac 是 Apple 晶片或 Intel，下載對應的 **Disk image (.dmg)**。
打開它，把 Infinitary 拖到「**應用程式**」。
如果你改選 **ZIP**，請打開它，再把解壓縮出來的 Infinitary 程式移到「**應用程式**」。

## 在 Linux 上 {#on-linux}

Ubuntu 或 Debian 請選擇 **.deb** 套件，Fedora 或 openSUSE 請選擇 **.rpm** 套件，再用系統的軟體安裝程式打開。
openSUSE 在安裝沒有簽章的套件前會先詢問，所以在 openSUSE 上請在終端機執行 `sudo zypper install --allow-unsigned-rpm ./infinitary-*.rpm` 來安裝 .rpm。
Arch 或 Omarchy 請使用 Arch 套件配方；NixOS 請使用 Nix 配方。
在其他 x64 或 ARM64 Linux 系統上，請下載 **AppImage**，在它的檔案內容中允許它以程式執行，然後打開它。
AppImage 無法讓你的電腦確認是你本人，所以在那裡只能從核准使用機密的手機、Mac 或 Windows PC 允許船員使用機密；.deb、.rpm 和 Arch 套件會在電腦本身上確認你本人。

在裝有 systemd 的 Linux 上，Infinitary 讓船員的程式在自己的群組中執行，處理器優先順序低於你的桌面，並受一個記憶體上限約束，為應用程式和桌面留出空間。
程式達到這個上限時，電腦會讓它們變慢，只有這樣仍不夠時才停止其中一個；該程式所屬的船員會收到通知，並決定怎麼做。
沒有 systemd 時（例如在容器中），沒有這個上限；記憶體耗盡時，電腦會先於 Infinitary 停止船員的某個程式。

## 在 Windows 上 {#on-windows}

Windows 版 Infinitary 是實驗版。
下載適用於搭載 Intel 或 AMD 64 位元處理器之 Windows 11 電腦的 **安裝程式 (.exe)**。
這個安裝程式還沒有用 Microsoft 驗證的憑證簽署，所以 Windows 不認得它的發行者，會在安裝前警告兩次：

1. 如果瀏覽器說這個檔案不常被下載，選擇 **保留**，再選擇 **仍要保留**。
2. 打開它時，Windows 會顯示「Windows 已保護您的電腦」，發行者不明。
   選擇 **其他資訊**，再選擇 **仍要執行**。

如果智慧型應用程式控制已開啟，Windows 會封鎖這個版本，也不提供執行它的方法。
請讓智慧型應用程式控制保持開啟，等待簽署過的版本。

安裝程式只為你一個人安裝 Infinitary，把它加到開始功能表並打開它。
如果你的電腦沒有 Git for Windows，Infinitary 會在第一次啟動時提議安裝它，因為你的船員需要它。

Infinitary 讓船員的命令受一個記憶體上限約束，為應用程式和桌面留出空間。
命令在這個上限之外再要求記憶體時，Windows 會拒絕，命令可能因記憶體不足的錯誤而失敗，而不是佔滿你電腦的記憶體；該命令所屬的船員會收到通知，並決定怎麼做。

## 在 iPhone 和 iPad 上 {#on-iphone-and-ipad}

在 [App Store](https://apps.apple.com/app/infinitary/id6838484382) 取得 iPhone 和 iPad 版 Infinitary。
如何加入你的電腦，請參閱 [iPhone 和 iPad](/zh-hant/iphone-and-ipad/)。

## 你需要什麼 {#what-you-need}

- **一台電腦。**
  搭載 macOS 12 或更新版本的 Mac、搭載 x64 或 ARM64 處理器的 Linux 電腦，或搭載 x64 處理器的 Windows 11 電腦（實驗版）。
- **一個 AI 訂閱方案。**
  你的大副至少需要一個能回應的訂閱方案：Codex、Grok、Claude、Kimi Code、Copilot、OpenCode Go、搭配 API 金鑰的 OpenRouter，或搭配你 AWS 登入的 Amazon Bedrock。
- **使用 Claude 需要 Claude Code。**
  如果你使用 Claude 訂閱方案，請先在那台電腦上安裝 Claude Code。
  Infinitary 會使用你安裝的 Claude Code。

## 第一次啟動 {#your-first-launch}

1. 打開 Infinitary。
   你的大副會歡迎你，並問它應該住在哪裡。
2. 選擇 **這台電腦**，讓大副留在你正在使用的電腦上。
   接著會為每個供應商顯示一個按鈕。
3. 選擇你的供應商，依它要求的方式登入：在瀏覽器中登入、輸入代碼，或貼上金鑰。
4. 有訂閱方案能回應時，訊息框就會打開，你的大副也準備好了。

請把大副設定在一台盡量保持開機的電腦上。
你的其他裝置需要大副醒著才能使用。
如果想讓它住在另一台保持開機的電腦上，請改選 **另一台電腦**。
如果你的大副已經在另一台電腦上執行，請選擇 **一台已在執行的電腦**，從你正在使用的電腦上控制它。
每個選項的說明請參閱[第一次啟動](/zh-hant/first-launch/)。

日後要更新或移除 Infinitary，請參閱[更新與移除 Infinitary](/zh-hant/update-and-remove/)。
如果有東西無法運作，請參閱[取得協助](/zh-hant/get-help/)。
